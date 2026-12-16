# Spec 021: scale point labels, forced submit after leaving the exam page, Assessments log (contract)

Branch `feat/021-exam-rules-and-logs` from `feat/020-choices-and-remark` (db2f160).
One migration: `20261218_000091` (head). Agents never add migrations.
Settings: `ASSESSMENT_EXIT_THRESHOLD_SECONDS` (default 3), `ASSESSMENT_LOG_RETENTION_DAYS` (default 365).
Logging: write only through `backend/app/services/assessment_log.py` (`activity`, `error`, `error_now`);
event types are the constants there. Never log answers, keys, marking guides, passwords, codes, tokens.

## 1. Labels on every scale point (no schema migration)

- `ScaleLabels` (schemas/hci_content.py) gains `points: list[str] | None` and `points_ar: list[str] | None`.
  When present, `points` has exactly `scale_max - scale_min + 1` entries (10 on the 1–10 scale);
  `points[0]` equals `min` and `points[-1]` equals `max` (the editor keeps them in step; the
  server normalises: when points is given, min/max are taken from its ends).
- Valid: no `points` (ends only), or every entry non-empty (all labelled). Publish blocks any
  `points` with some empty entries: "Question {n}: label every point of the scale, or only the
  two ends." When the test offers Arabic, `points_ar` must also be complete when `points` is
  (existing "Arabic text is incomplete" rule).
- Import CSV/XLSX: optional columns `label_1..label_10`, `label_1_ar..label_10_ar` (label_1 = the
  lowest point). If any are filled, all ten build `points` (label_min/label_max columns still work;
  label_1/label_10 win if both). Templates, GUIDE and the ChatGPT/Claude prompt updated.
- Player/preview: each label under its number; under 480 px a vertical list "number, label".
  Arabic RTL, Arabic labels when the attempt language is Arabic. "Not applicable" unchanged.
- Answer sheet and 017 report: a scale answer reads "7, Somewhat enjoy" when that point has a label
  (in the attempt's language), and "Not applicable" for `na`. The 018 export carries no answers by
  design (spec 018), so nothing changes there. Scoring and stored answers unchanged.

## 2. Leaving the exam page (kinds exam, reasoning, conduct only)

- Test setting `exam_exit_limit: int | null` on `GET/PATCH /assessments/bank/{id}` (null = "Count only,
  never submit"; 1..10). Owner decision: every new test starts as null (count only); HR sets a limit per test deliberately. Other kinds always null and
  PATCH refuses a number for them (422). Existing tests stay null.
- At attempt start (`assessment_station` open/start, where `show_sections` is frozen): `exit_limit`
  is copied to `hci_assignments.exit_limit` unless the attempt is exempt (`exit_exempt_at` set), in
  which case it stays null (count only). The packet/intro returns `exit_rule: {limit: int|null,
  exempt: bool, acknowledged: bool, threshold_seconds: number}`; the page uses
  `threshold_seconds` (ASSESSMENT_EXIT_THRESHOLD_SECONDS) for its reload check.
- Intro (`_intro`): when `limit` is set, the rules include, in the person's language, "If you leave
  this page {N} times, your exam is submitted automatically." and the web requires an "I understand"
  tick before Start. `POST /exam-station/attempt/acknowledge-exits` (or a field on the start call)
  stores `exit_rule_acknowledged_at` once (first time wins); start is refused with 409
  `EXAM_EXIT_RULE_NOT_ACKNOWLEDGED` when a limit is set and it was not acknowledged.
- `POST /exam-station/attempt/exits` body `{client_exit_id (≤64), left_at, returned_at, away_ms?,
  sent_at?}` (ISO times from the client). `away_ms` (0..7 days): time away on the page's monotonic
  clock (`performance.now()`); `sent_at`: the page's wall clock when the request left. Server:
  idempotent per `client_exit_id`. With `sent_at`, both client times are moved by (server receipt −
  `sent_at`), so a fast or slow computer clock neither changes the count nor moves the exit. With
  `away_ms`, seconds away = `away_ms` (cut to 0.1 s), capped to the attempt's own span
  (start..min(now, deadline)); the return is kept inside that window and the departure is
  `away_ms` before it. Without `away_ms` (older pages): seconds away = returned_at − left_at,
  clamped to ≥0 and to the attempt's own start/now (unchanged). `counted = seconds ≥
  settings.threshold` (2900 ms not counted, 3000 ms counted at the default 3). Only while the
  attempt is in progress. `exam_leave_count/seconds` = max(counted exits, the page's own autosave
  `leave` totals), never going down; the answer sheet's `exit_log.unsent_leaves` =
  max(0, `exam_leave_count` − exits stored) shows HR leaves the page counted but never sent as
  exits ("The page also reported N leaves that were not sent as exits"; also on the 017 report).
  Only stored exits drive the limit. Response `{counted, seconds_away, used, limit, final_warning, forced}`
  where `used` = counted exits stored by the server (a reload or second sign-in cannot reset it),
  `final_warning` = (limit set and used == limit − 1), `forced` = the attempt was just submitted.
  Before sending an exit the page saves pending answers (waits for the save in flight and
  sends unsaved edits, at most 3 s, then sends the exit anyway).
  When `used` reaches `limit`, the server submits at once with the saved answers
  (`submit_reason = "forced"`), ends the station session like a normal submit, starts AI marking as
  for a normal submit, and logs `exam_submitted {reason: forced}`. Exits after submit return
  409 `EXAM_ATTEMPT_SUBMITTED`. The existing `leave` totals on autosave keep working; they never
  drive the count (see `unsent_leaves`).
- `submit_reason`: "person" for the normal submit, "time_up" for deadline/expiry paths
  (`_expire_if_due`, `finalize_expired`, deadline submit), "forced" as above. Older attempts: null.
- Web: an exit starts when the page is hidden or the window loses focus; it ends on return; the
  client sends every exit (the server decides if it counts). A reload is not an exit: an exit
  opened while the page unloads (after beforeunload/pagehide that is not a back/forward-cache
  save, or ≤1 s before pagehide) is an unload exit; after the reload it ends at the new page's
  `performance.timeOrigin`, and is dropped (never sent) when pagehide → timeOrigin is under 3 s
  (an ordinary F5). The spec 015 leave counter ignores leaves while the page unloads too. Offline: queue and send on reconnect;
  going offline alone is not an exit. On return from a counted exit: blocking dialog "You left the
  exam page. Exits used: {used} of {limit}. After {limit} your exam will be submitted automatically.
  You were away for {duration}." (+ "This is your final warning." when final_warning), one button
  "Continue"; the timer keeps running. When `forced`: "Your exam was submitted because you left the
  exam page {limit} times." then the normal thank-you screen; it cannot be reopened. Count-only
  tests: no dialog (today's behaviour). English and Arabic.
- Exemption (HR and general admin; others 403): `PUT /assessments/attempts/{id}/exit-exemption`
  (or `/assessments/exam-requests/{id}/exit-exemption` before open, see "As built")
  body `{reason (3..500)}` before the attempt starts (409 `EXAM_ATTEMPT_STARTED` after), and
  `DELETE` to remove it before start. Sealed reason, audit + log `exit_exemption_set`. Where an
  attempt id exists before start (assigned exam rows in Codes & sessions / the person's exams),
  HR sees "No forced submit for this attempt". Exits are still counted and shown.
- HR surfaces (HR/general admin and leaders who already see the result, never the person):
  - `submit_reason` + `forced: bool` on result rows (Results list, person panel, Employees panel,
    Candidates page rows, marking queue); filter `submit_reason=forced` on Results and marking.
    Red chip "Force-submitted".
  - Answer sheet (HR) gains `exit_log: {limit, exempt, acknowledged_at, submit_reason,
    exits:[{left_at, returned_at, seconds_away, counted}]}` shown as a block at the top; the 017
    report shows the same block; the 018 export adds a "Submit reason" column (Person / Time ran
    out / Forced: left the exam page / blank for older).
  - Overview needs_action gains `forced_to_review` (force-submitted attempts released or waiting,
    not reset, in the last 30 days, scope as other items) → "Force-submitted exams to review" linking
    to Results filtered `submit_reason=forced`.
- No "mark as mistake" action; the remedy is the existing Reset attempt.
- As built (agent B, backend):
  - Where the exemption lives (agent E): on the exam request from approval until the person
    opens the exam, then on the attempt until Start. `assessment_exam_requests` gains
    `exit_exempt_at`, `exit_exempt_by_admin_user_id`, `encrypted_exit_exempt_reason` (in
    migration `20261218_000091`). `PUT/DELETE /assessments/exam-requests/{request_id}/exit-exemption`
    (body `{reason (3..500)}`, HR and general admin, others 403 `ASSESSMENTS_HR_REQUIRED`): allowed
    while the request is `approved` and no started attempt exists; after Start (or a completed
    request) 409 `EXAM_ATTEMPT_STARTED`; another status (waiting, declined, cancelled) 409
    `EXAM_REQUEST_NOT_READY`; unknown 404 `ASSESSMENTS_NOT_FOUND`. When the exam is already open
    (attempt `assigned`) the request route changes the attempt too. At open (`_open_attempt`, where
    `exit_limit` is frozen) the request's exemption is copied onto the attempt (reason re-sealed for
    the attempt row, `exit_limit` null). The attempt routes
    (`PUT/DELETE /assessments/attempts/{id}/exit-exemption`, opened, not started) still work and
    are mirrored onto the request, so a voided and re-opened attempt keeps the exemption. The
    reason is sealed per row with purpose `exit_exemption`. On an attempt, PUT clears
    `exit_limit`, DELETE puts the packet value back, Start re-applies it (null when exempt); both
    bump the attempt `revision`, so a stale Start gets 409 `HCI_REVISION_CONFLICT` and the page
    reloads the intro. Responses: `{request_id, attempt_id|null, exempt, exempt_at,
    exempt_by:{id,name}|null, reason, limit, revision|null}` (before open, `limit` is the test's
    current rule and `revision` null). Audit `assessment_exit_exemption_set` / `_removed`
    (entity: the attempt when open, else the request); one Logs entry `exit_exemption_set
    {exempt, request_id}` per change.
  - Rows carrying it: Codes & sessions "ready for a code" (`GET /assessments/exam-codes/ready`)
    exams are `{request_id, title, exit_limit, exit_exempt}` (`exit_limit` null when count only or
    exempt); session rows (`GET /assessments/exam-sessions`) have
    `ready: {attempt_id, title, exit_limit, exit_exempt, revision} | null` for an opened, not
    started exam; the person's assessments rows and candidate page exams carry `exit_exempt` from
    the live attempt, else from the request. Web: the action ("No forced submit for this
    attempt", required reason, Remove with a confirm naming person and exam) uses the attempt
    route when an attempt is open and the request route otherwise (ready-for-code exams, the
    person's table rows with status approved/assigned/voided).
  - Intro `exit_rule` also carries `acknowledged: bool`. The acknowledgement answers
    `{acknowledged_at, exit_rule}`; `POST /attempt/start` also accepts
    `exit_rule_acknowledged: true`.
  - `POST /exam-station/attempt/exits` body may carry `attempt_id` (optional): after a submit the
    session is freed (back to the list), so only with it can the page get 409
    `EXAM_ATTEMPT_SUBMITTED` (details `{forced, limit}`); without it the answer is 404
    `EXAM_NO_ATTEMPT`. A retry of a stored `client_exit_id` returns the same outcome with the
    current `used`. Seconds are cut to 0.1 s (2.99 s is 2.9 s, not counted); times are clamped to
    `started_at`..min(now, deadline). An exit that arrives after the deadline is stored, then the
    attempt is submitted as `time_up` (409 `EXAM_ATTEMPT_EXPIRED`). Not count-limited per IP
    (an exam room shares one address).
  - Rows: `submit_reason`/`forced` on staff result rows (Results list, marking queue, person
    panel results and unified rows, candidate page exams, answer sheet); the person's own
    results never carry them. Unified/candidate rows also carry `exit_exempt`. Marking queue
    filter `GET /assessments/marking?submit_reason=`. Overview `needs_action.forced_to_review`
    is the Results list query with `submit_reason=forced` and submitted in the last 30 company
    days (HR and leaders, each in his own Results scope).

## 3. Assessments > Logs (HR and general admin only; 403 otherwise, leaders too)

- Nav: new item "Logs" (HR only) in the Results group, route `/assessments/logs`, tabs
  `activity | errors | reports`, one filter bar: person (employee id), test (instrument id), attempt
  id, event type, date range (company time zone, ≤ 366 days), free text (summary contains). Filters in
  the URL. Arabic like the other 019/020 pages.
- With no `date_from`/`date_to` (and no `attempt_id`) the activity/error lists and their CSV use
  the last 30 company days, today included; `meta.range = {date_from, date_to, default_range}`
  says which days were used (the web date filter shows them with "Showing the last 30 days").
  Grouped errors are bounded by the same range. Problem reports have no default range.
- `GET /assessments/logs/events?kind=activity|error&...&page&page_size(≤100)` → rows
  `{id, occurred_at, kind, event_type, summary, person:{id,name,type}|null, test:{id,code,title}|null,
  attempt_id, admin:{id,name}|null, details, group_key}` newest first; for `kind=error` add
  `?grouped=true` → one row per group_key with `count`, `first_at`, `last_at` (default grouped).
- `GET /assessments/logs/reports?status=&...` → problem reports `{id, created_at, where,
  problem_type, message, context, status, note, handled_by:{id,name}|null, handled_at, person, test,
  attempt_id}`; `PATCH /assessments/logs/reports/{id}` `{status, note}` sets handled_by/at.
- `GET /assessments/logs/attempts/{attempt_id}/timeline` → all three kinds for one attempt, oldest
  first, `{at, kind: activity|error|report, ...}`. "View log" on the answer sheet (HR) opens it.
- `GET /assessments/logs/{events|reports}.csv?...` → CSV of the current filter (UTF-8 BOM, formula
  guard like spec 018). Viewing (first page of a tab) and exporting write `record_audit_log`
  (`assessments.logs.viewed` / `assessments.logs.exported`, filters and counts only).
- Errors captured: failed saves, expired/invalid exam sessions, wrong codes, lockouts, AI marking
  and AI summary failures, import failures, export failures, and every 5xx on `/exam-station/*`
  and `/assessments/*` (exception handler/middleware; details: route, status, error code, request id,
  app version, user agent). Repeats group by `group_key` (e.g. `"{event_type}:{error_code}:{route}"`).
  `POST /exam-station/client-errors` (signed-in exam session) lets the exam page send a client error
  (rate-limited, ≤ 20 per minute per session) as `client_error`. A client error (also each entry of
  a problem report's `context.client_errors`) is `{at, kind, name, message, source, status}` and
  is stored trimmed: error name, path without origin/query/fragment, status, at most 80 characters
  of message (longer text is cut, not refused). Never request or response bodies. Log `details`
  are checked at any depth (dicts inside lists too) and any `message` is cut to 80 characters.
- Problem reports: `POST /exam-station/problem-reports` (exam session) and
  `POST /assessments/me/problem-reports` (employee portal session, for the questionnaire player):
  `{where, problem_type: page_not_loading|cannot_answer|picture_missing|timer_wrong|other,
  message ≤1000, attempt_id?, context:{question_number, language, browser, screen, online,
  client_errors ≤20}}`. Sending never pauses the timer and never counts as an exit (the dialog does
  not blur the window; the exit tracker ignores focus moves inside the page). Logged
  `problem_reported`. Overview needs_action gains `open_problem_reports` (HR only).
  Web (agent E): "Problem reports to look at" → `/assessments/logs?tab=reports&status=open`,
  hidden when null or absent, in the all-clear row when 0.
- Marking started by a person (agent E): the marking screen has no per-attempt GET (it shows
  the queue), so it calls `POST /assessments/attempts/{id}/marking-opened` when a marker opens
  an attempt; the server writes `marking_started {by: "person"}` once per attempt per marker
  (exists-check on attempt + admin + event type) and answers `{logged: bool}`; 404 when the
  attempt is not awaiting marks or this person can't mark it.
- Retention: a clean-up deletes entries (by `occurred_at`) and resolved reports (by `updated_at`)
  older than `ASSESSMENT_LOG_RETENTION_DAYS`, 5,000 ids per statement with a commit per batch and
  at most 40 batches per table per run (the rest on the next run); indexes
  `ix_assessment_log_events_occurred (occurred_at)` and
  `ix_assessment_problem_reports_status_updated (status, updated_at)` in migration 000091, from the in-process 15-minute loop (like the export clean-up) and
  the worker maintain step. Candidate deletion (`assessment_candidates._remove`) deletes the
  candidate's log entries and problem reports (also covered by the employee FK cascade).
- Request id: middleware reads `X-Request-ID` from the request (else generates) and keeps it on
  `request.state.request_id`; the response header echoes it; errors store it.
