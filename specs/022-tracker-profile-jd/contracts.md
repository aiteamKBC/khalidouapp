# Spec 022 contracts: tracker Assessments and Profile, own-device exams, job descriptions

Source of truth for the parallel agents. The brief is the owner's message of
16 Dec 2026 (copied in `spec.md`). AGENTS.md and the brief win over this file;
this file wins over an agent's own idea. Schema is final: **agents never create
Alembic migrations**; ask the lead.

All responses use the existing envelope `success_response(data=...)`, errors
use the existing `AppError`/`HTTPException` pattern with a stable `code`.
Times are ISO-8601 UTC on the wire; the UI shows the company time zone.

## 0. Schema (migration `20261219_000092`, the single head)

| Table / column | Meaning |
|---|---|
| `assessment_device_tickets` | id, company_id, employee_id, device_id, ticket_hash (sha256 hex, unique), window_key_hash (sha256 hex), agent_version, issued_at, expires_at, redeemed_at, session_id |
| `assessment_exam_station_sessions.access` | `code` \| `own_device` (NULL on old rows = code) |
| `assessment_exam_station_sessions.tracker_device_id` | FK devices, own-device sessions only |
| `assessment_exam_station_sessions.window_key_hash` | sha256 hex of the tracker window key |
| `assessment_exam_requests.available_from/available_until` | optional window, UTC; NULL = no limit |
| `assessment_exam_exits.tracker_window` | bool; exit overlapped a tracker focus event; never counted |
| `assessment_tracker_focus_events` | id, company_id, employee_id, device_id, client_event_id (unique per device), kind, shown_at, hidden_at, created_at |
| `assessment_company_settings` | company_id unique, own_device_exams bool (default true; missing row = true), updated_at, updated_by_admin_user_id |
| `employees.about_me` (Text, ≤1000 chars, enforced in schema) and `about_me_updated_at` | |
| `employee_profile_corrections` | id, company_id, employee_id, field, requested_value, comment, status open\|done, hr_note, created_at, handled_at, handled_by_admin_user_id |
| `job_descriptions` | id, company_id, employee_id (NULL = Unassigned; unique per company when set), handbook_ref, source_name (Unassigned only), signed_on_paper_on (date), signed_marked_at, signed_marked_by_admin_user_id, created_by_admin_user_id, created_at, updated_at |
| `job_description_versions` | id, company_id, job_description_id, number (1..n), state draft\|sent\|approved\|changes_requested\|superseded, job_title, department, language, effective_date, content (JSON), content_hash, update_job_title (default true), what_changed, based_on_version_id, created_at/by, updated_at, sent_at/by, viewed_at, reminder_sent_at, responded_at, approved_at, approved_content_hash, approved_device_id, approved_via portal\|tracker, approved_app_version, pdf_storage_key (unused since 17 Dec 2026: PDFs are built on every download, never stored) |
| `job_description_requests` | id, company_id, job_description_id, version_id, employee_id, kind changes\|edit, comment (10..2000), section, status open\|done, created_at, handled_at, handled_by_admin_user_id |
| `job_description_events` | id, company_id, job_description_id, version_id, event, actor_admin_user_id, actor_employee_id, detail JSON, created_at |

Models: `app/models/assessments.py` (AssessmentDeviceTicket,
AssessmentTrackerFocusEvent, AssessmentCompanySettings, new columns) and
`app/models/job_description.py`.

## 1. Settings (all have defaults; no .env change needed)

| Setting | Default |
|---|---|
| `ASSESSMENT_OWN_DEVICE_MIN_AGENT_VERSION` | `2.0.24` |
| `ASSESSMENT_DEVICE_TICKET_SECONDS` | `60` |
| `ASSESSMENT_EXAM_HOLD_GRACE_MINUTES` | `5` |
| `JOB_DESCRIPTION_REMINDER_DAYS` | `3` |
| `JOB_DESCRIPTION_STORAGE_PATH` | `./storage/job-descriptions` (no longer written: PDFs are built on download, import previews use the system temp folder) |

## 2. Own-device exams (agent X: backend + web HR bits)

### Assigned device (the exam device)
Usable device = `devices` row with `status == "active"`, `revoked_at IS NULL`.
`exam_device(db, employee)` (`app/services/assigned_device.py`) decides, with
`state`:

| state | when | exam device |
|---|---|---|
| `chosen` | a usable device has `exam_device_marked_at` | that device |
| `only` | exactly one usable device, none marked | that device |
| `unchosen` | two or more usable devices, none marked | none |
| `none` | no usable device | none |

`assigned_device()` returns the exam device (or None) and is used by tickets,
the Employees list/panel, the Devices page, the Profile and the exit check.
"Pending a change" = an unresolved `device_sign_in_attempts` row
(`resolved_at IS NULL`) for that device: then no ticket.

Marking (migration `20261220_000093`: `devices.exam_device_marked_at`,
`exam_device_marked_by_admin_user_id`, partial unique index
`uq_devices_exam_device_employee` on `employee_id` where marked):
`POST /devices/{id}/exam-device`, HR or general admin (403 `HR_REQUIRED`),
active devices only (409 `DEVICE_NOT_ACTIVE`). One per employee: marking
another moves the mark; audit `exam_device_marked` with
`previous_device_id`. Registering never creates or moves the mark. Revoke and
reassign clear it (audit detail `exam_device_mark_cleared`); reactivate does
not restore it.

Device rows (`GET /devices`, `GET /devices/{id}`, the mark answer) carry
`exam_device_marked: bool` and `employee_exam_device: {state,
active_devices}`. `GET /devices?exam_device=unchosen` lists the active
devices of people in state `unchosen`.

### Ticket
`POST /agent/exam-ticket` (device auth `get_current_device`). Body
`{window_key: str(43..128), agent_version: str}`. The tracker generates
`window_key` (32 random bytes, base64url) per exam window and never shows it to
the page. Checks, in order, each refusal logged as an error
(`own_device_ticket_refused`, detail `{reason}`) and returned as 403 with code:

| Check | Code |
|---|---|
| company setting `own_device_exams` false | `OWN_DEVICE_EXAMS_OFF` |
| employee not active (archived, candidate, inactive) | `EMPLOYEE_NOT_ACTIVE` |
| several active devices and none chosen by HR | `EXAM_DEVICE_NOT_CONFIRMED` |
| device is not the employee's exam device | `DEVICE_NOT_ASSIGNED` |
| device pending a change (open sign-in attempt) | `DEVICE_CHANGE_PENDING` |
| agent_version below the minimum (semantic compare; unparsable = below) | `TRACKER_TOO_OLD` (detail `minimum`) |

Success: `{ticket, expires_at, exam_path: "/exam"}`; ticket = `kxt_` +
32 random bytes base64url. Store sha256(ticket), sha256(window_key). Activity
log `own_device_ticket_issued`.

### Redeem
`POST /exam-station/sign-in/ticket` body `{ticket}`, header
`X-Khaliduo-Window: <window_key>`. Refused (401 `EXAM_TICKET_INVALID`, one
message "This exam link can only be opened from the Khaliduo tracker.") when:
unknown, already redeemed, expired, header missing or hash mismatch, device
no longer the assigned device or revoked, or the employee is not active. Each
refusal is an error log entry `own_device_ticket_refused` with reason
(`unknown|reused|expired|no_window|window_mismatch|device_changed|inactive`).
Success: opens a station session exactly as `sign_in` does (takeover rules
unchanged) with `access="own_device"`, `tracker_device_id`, `window_key_hash`;
returns the same payload as `/exam-station/sign-in` plus `access`. Activity
`own_device_session_started`; audit-free (no admin) but logged.

Own-device session rules (`authenticate_session`): if `access == own_device`
every request must carry `X-Khaliduo-Window` whose sha256 equals
`window_key_hash`, else 401 `EXAM_SESSION_INVALID` and error log
`own_device_window_mismatch`. In an own-device session `_list_requests` lists
every request that `_ready_requests` would put on a code (no code needed),
plus started/taken as today. Timer, saving, exits, forced submit, marking and
release are unchanged.

`GET /exam-station/session` (or the existing session payload) exposes
`access: "code" | "own_device"` so the page can skip the code screen.

### Availability window
`available_from/available_until` on requests. Helpers in
`app/domain/assessments/availability.py`: `window_state(now, from, until) ->
"open" | "not_yet" | "closed"`. Enforced in one place before an attempt is
opened or started (`open_exam`, `_open_attempt`, `start`): 409
`EXAM_NOT_AVAILABLE_YET` / `EXAM_WINDOW_CLOSED`. Not-yet/closed requests are
never put on a code. Listed everywhere with `available_from`,
`available_until`, `window_state`. Set by:
- `POST /assessments/exam-assignments` and the bulk assign payloads
  (`BulkAssign`, `BulkAssignSave`): optional `available_from`,
  `available_until` (until must be after from and in the future).
- `PUT /assessments/exam-requests/{id}/availability` body `{available_from,
  available_until}` (HR; 409 once the attempt has started).

### Station / tracker exam list states
For the tracker and the portal: `ready` (Start), `waiting_hr` (pending
leader/HR), `scheduled` (approved but window not yet open), `closed` (window
over, not taken), `in_progress`, `done`.

### Company setting
`GET/PUT /assessments/settings` (HR and general admin) `{own_device_exams:
bool}`; audit `assessment_settings_updated`. When off, tickets are refused
(`OWN_DEVICE_EXAMS_OFF`) and the tracker's Start opens `/exam` asking for the
code. Web: a switch on the Codes & sessions page header ("Allow exams without
a code on the employee's assigned device").

### Codes & sessions, Employees list
`exam_sessions` rows gain `access` and `device_name`; HR can close any session
(existing). Employees list rows and the person panel gain `assigned_device:
{name, agent_version} | null` ("Assigned device: <name>" / "No assigned
device") and `exam_device: {state, active_devices}`; state `unchosen` shows
"Several devices, none chosen". `GET /assessments/employees?exam_device=unchosen`
lists only those people. The tracker summary
(`GET /agent/me/assessments/summary`) carries `exam_device: {state,
this_device}`; with `unchosen` the tracker says "Ask HR to confirm your exam
device".

### Exam hold (idle alert) and tracker exits
`GET /agent/exam-hold` (device auth) → `{active: bool, hold_until: iso|null,
attempt_id|null, server_time}`. Active while the employee has an exam,
reasoning or conduct attempt `in_progress` (any session, any browser) and now <
`deadline + ASSESSMENT_EXAM_HOLD_GRACE_MINUTES`; `hold_until` = that bound.
The heartbeat response gains `exam_hold_check: true` when the employee has an
in-progress exam attempt (cheap indexed query), like `capture_pause_check`.

`POST /agent/focus-events` (device auth) body `{client_event_id, kind,
shown_at, hidden_at|null}` (upsert by client_event_id; kind in
`idle_alert|update|tracking_start|pause_reminder|other`). `record_exit` marks an
exit `tracker_window=true, counted=false` when `[left_at, returned_at]`
overlaps a focus event of that employee (hidden_at NULL = still open, treated
as now). Stored, shown in the exit list as "Tracker window", never counted.

### Editor note
`GET /assessments/tests/{id}/tracker-readiness` → `{minimum_version,
below_count, assigned_count}`: assigned employees (open requests/attempts for
this test) whose assigned device's agent_version is below the minimum, or who
have no assigned device. Shown beside "Exits allowed": "Employees need tracker
<version> or later for this limit to be fair on tracked computers. <n> of <m>
assigned employees are below it."

### As built (review fixes, backend)
- Focus events (`record_focus_event`): `sent_at` shifts the times only when
  within 60 s of the server clock (else the raw times are used); `hidden_at`
  is clamped to at most server time + 5 s and at most 30 min after `shown_at`
  on insert and update; no event counts for more than 30 min, open or closed
  (`exam_exits.focus_event_end`). Once `hidden_at` is set the event is final
  (later reports: `accepted: false`). An open event can be closed only within
  32 min of `shown_at` (30 min open limit + 2 min live delay; refusing a close
  sooner would leave it open, which uncounts more exits, not fewer).
- `record_exit` only reads focus events of one computer: an own-device session
  uses its `tracker_device_id`; a code session uses the employee's current
  `assigned_device` (the computer HR knows as his tracking computer; another
  install of his cannot excuse exits). No assigned device: no tracker window.
- Own-device sessions re-check on the exam list, opening and starting a new
  attempt: switch on, `assigned_device(employee).id == tracker_device_id`, no
  pending change; else 401 `EXAM_SESSION_INVALID` ("Exams without a code are
  no longer available on this computer. Ask HR for a code."). An attempt
  already in progress continues (reopen, save, submit). Turning the switch off
  ends open own-device sessions (`closed`) except one with an attempt in
  progress; the audit carries `own_device_sessions_closed`.
- Availability window (M6): the window lives on the requests only, so a rule
  that carries one delivers once, to everyone, inline (bulk assign never leaves
  the rest to the worker). `apply_rule_window` answers 422
  `ASSESSMENT_WINDOW_NOT_ALLOWED` for a rule that repeats, includes people who
  join later or has a worker run pending; editing, pausing or resuming a rule
  whose requests carry a window is 409 `ASSESSMENT_RULE_HAS_WINDOW` (ending it
  is allowed; assign again for other people).
- Redeem of an unknown ticket is refused without a log entry (no known owner).
  Tickets older than 1 day are deleted by the Logs retention step
  (`assessment_logs.cleanup`, result key `device_tickets`).
- Tracker Profile / Assessments routes refuse archived employees too.

### Logs
Activity types added to `assessment_log.ACTIVITY_TYPES`:
`own_device_ticket_issued`, `own_device_session_started`. Error types:
`own_device_ticket_refused`, `own_device_window_mismatch`. Never log tickets,
keys or hashes.

## 3. Tracker API for the Assessments section (agent X backend, agent D client)

All device-authenticated, `/agent/me/...`, resolving the employee from the
device and calling the same services as the portal (no new rules):

| Route | Returns / does |
|---|---|
| `GET /agent/me/assessments/summary` | `{exams:[{request_id, test_name, minutes, state, available_from, available_until, due_at}], requests:[...existing portal shape], due:[{kind: questionnaire\|survey\|checkin, title, due_at}], results:[...released, same as portal list], badge: int}` |
| `GET /agent/me/assessments/catalogue` and `POST /agent/me/assessments/exam-requests` | same as portal catalogue / create request |
| `POST /agent/me/assessments/exam-requests/{id}/cancel` | same as portal |

Questionnaires, the staff survey and check-ins open the portal
(`openEmployeePortal("assessments")`, existing handoff) so the existing
screenshot-pause rules apply unchanged. Results never include correct
answers (reuse the portal serializer).

## 4. Profile (agent P: backend, agent W: web portal)

`app/services/employee_profile.py: profile_for(db, employee, *, viewer)` with
viewer kind `self | hr | leader`. One payload:

```
{
  identity: {employee_id, name, photo_url, job_title, employee_code, email},
  work: {teams:[{id,name}], team_leaders:[{name}], join_date, service:{years,months},
         status, time_zone, schedule:{type, shift_start, shift_end, working_days,
         weekly_minutes}, leave:{allowance_days, balance_days}|null},
  professional: {specialisation, seniority, stack},
  about_me: {text, updated_at},
  device: {name, agent_version}|null,
  job_description: {...§5 employee view}|null      # omitted for leader
  documents: [{version_id, number, title, approved_at, download_path}]  # omitted for leader
  corrections: [{id, field, requested_value, status, created_at}]       # self and hr only
  editable: {about_me: bool, photo: bool}
}
```
Never: salary, deductions, bank, overtime rates, HR notes, other people's data.

Routes:
- Employee portal: `GET /employee-portal/profile`, `PATCH
  /employee-portal/profile` `{about_me?, photo_url?}` (photo uses the
  existing avatar path), `POST /employee-portal/profile/corrections`
  `{field, requested_value(1..500), comment?(..1000)}`; field in
  `name|job_title|employee_code|email|teams|team_leader|join_date|status|time_zone|schedule|leave|specialisation|seniority|stack|device|other`.
- Tracker: `GET /agent/me/profile`, `PATCH /agent/me/profile` `{about_me}`,
  `POST /agent/me/profile/corrections`.
- Admin: `GET /employees/{id}/profile` (HR/general admin full; team leader for
  his own team members only, without `job_description`, `documents` and
  `corrections`; others 403/404 via `ensure_employee_access`).
- HR queue: see §6.

## 5. Job descriptions (agent J: backend, agent W: web)

### Content JSON (`job_description_versions.content`)
```
{
  "details": {"programme"?, "line_manager"?, "job_level"?, "job_title_translated"?, "department_stated"?},
  "note": str|null,
  "role_purpose": str|null,
  "sections": [{"heading": str, "list_label": str|null, "items": [str]}  |  {"heading": str, "text": str}],
  "outputs_and_performance_indicators": str|null,
  "skills": str|null,
  "effective_date_text": str|null,
  "acknowledgement_text": str
}
```
`content_hash` = sha256 of `json.dumps(content, sort_keys=True,
ensure_ascii=False, separators=(",",":"))` plus job_title, department,
language, effective_date. Limits: title/department ≤200, item ≤1000, text
≤5000, ≤30 sections, ≤60 items per section.

### States
draft (HR only) → sent → approved | changes_requested. HR can withdraw sent →
draft. Editing a sent/approved/changes_requested version creates a new draft
copied from it (`based_on_version_id`). Approving supersedes the previously
approved version (`superseded`). In force = latest approved. At most one
draft and one sent version at a time per job description.

Page filter states (derived per job description): `none` (employee without
a JD), `draft`, `waiting` (has sent), `changes_requested`, `approved`,
`edit_requested` (open edit request), `unassigned`.

### Rules
- Visibility: the employee himself (portal and tracker), HR and general admin
  (`has_hr_authority`). Leaders, teammates, candidates: 404 from every JD
  route. Enforced in the service.
- Approve: single action, records version, content hash, time, device
  (tracker) and app version (tracker version or browser user agent, ≤80
  chars), `approved_via`. If `update_job_title`, set `employees.job_title` to
  the version's title (event `title_updated`); nothing else on the employee
  changes. Generates and stores the PDF (lazily regenerated on download if
  WeasyPrint is unavailable at approval time).
- Request changes (on sent): comment 10..2000, optional section heading; the
  version becomes `changes_requested`; open request row.
- Request an edit (on approved): same box; approved version stays in force.
- Notifications: employee gets one notification when sent and one reminder
  after `JOB_DESCRIPTION_REMINDER_DAYS` (background loop, once per version);
  HR (every HR/general admin) is notified of each approval, change request
  and edit request.
- Audit (`record_audit_log` for admins; a log entry for employee actions):
  view (HR), export, send, withdraw, approve, requests, import, signed on
  paper, PDF download. **Never include job description text in audit
  details or logs** (ids, numbers, states, counts only).
- Archiving an employee keeps the JD; he loses access with his account.

### Import (screen and CLI share `app/services/job_description_import.py`)
`parse(data) -> ParsedFile` validates the handbook format (§brief item 21).
`match(db, company_id, records) -> [Suggestion]`: pre-select when hint
confidence in `{"sure","likely","confirmed by owner"}` AND exactly one
non-archived, non-candidate employee has that exact name (casefold, trimmed).
Otherwise unselected; duplicates returned as candidates with team, job title,
status. `apply(db, company_id, admin, decisions)` creates Drafts (or a new
draft version for an employee who already has one) and Unassigned records;
two records to one employee is refused (422 `JD_DUPLICATE_EMPLOYEE`).
Nothing is created before Confirm; the uploaded file is not stored.

Routes (HR/general admin):
- `POST /job-descriptions/import/preview` (multipart file or JSON body) →
  `{records:[{index, handbook_ref, name_in_handbook, job_title, department,
  confidence, suggested_employee_id|null, candidates:[{id,name,team,job_title,status}]}],
  counts:{records, matched, ambiguous, unmatched}}`.
- `POST /job-descriptions/import/confirm` `{file_token, decisions:[{index,
  employee_id|null, skip:bool}]}`. The preview keeps the parsed file in a
  server-side cache keyed by `file_token` for 30 minutes (memory or
  the system temporary folder `khaliduo-jd-import`, deleted on confirm/expiry), never in
  the database.

CLI: `python -m app.jobs.import_job_descriptions --file PATH [--dry-run |
--apply --created-by EMAIL] [--company UUID]`. Dry run is the default and
prints `records=N matched=N ambiguous=N unmatched=N` only. Apply prints
created counts, writes one audit entry, never sends.

### HR routes
- `GET /job-descriptions` (filters state, department, team_id, q, page,
  page_size; returns rows and `counts` per state and `open_requests`).
- `GET /job-descriptions/{id}` (versions, events, open requests; audited view).
- `POST /job-descriptions/{id}/versions` (new draft from the latest version).
- `PUT /job-descriptions/versions/{vid}` (edit draft: job_title, department,
  language, effective_date, content, update_job_title, what_changed).
- `POST /job-descriptions/versions/{vid}/send` (draft → sent; requires
  `what_changed` when there is an earlier sent/approved version or an open
  request).
- `POST /job-descriptions/versions/{vid}/withdraw` (sent → draft).
- `POST /job-descriptions/send` `{ids?: [...], all_drafts?: true}` → preview
  `{count}` with `dry_run: true`, then send.
- `POST /job-descriptions/{id}/remind` (sent only).
- `POST /job-descriptions/{id}/attach` `{employee_id}` (Unassigned only).
- `PUT /job-descriptions/{id}/signed-on-paper` `{signed_on: date|null}`.
  Scanned copy upload is **not built** (no safe HR document store exists).
- `GET /job-descriptions/versions/{vid}/pdf` (approved only),
  `POST /job-descriptions/pdf/combined` `{ids?}` (all approved or ticked;
  each starts a new page).
- `GET /job-descriptions/export.csv` (state, version, sent, responded, days
  waiting, signed on paper; no text).
- `PATCH /job-descriptions/requests/{rid}` `{status: "done"}`.

### Employee routes (portal and tracker mirror)
- `GET /employee-portal/job-description` → `{in_force: Version|null,
  pending: Version|null (sent), previous_seen: Version|null, what_changed,
  open_request: {...}|null, documents:[...]}`. First fetch of a sent version
  sets `viewed_at` (event `viewed`).
- `POST /employee-portal/job-description/versions/{vid}/approve`
- `POST /employee-portal/job-description/versions/{vid}/request-changes`
  `{comment, section?}`
- `POST /employee-portal/job-description/request-edit` `{comment, section?}`
- `GET /employee-portal/job-description/versions/{vid}/pdf`
- Tracker: same under `/agent/me/job-description/...` (approve records
  `approved_via="tracker"`, device id and agent version).

### PDF
`app/services/job_description_pdf.py`, Jinja template
`templates/reports/job_description.html.j2` extending the spec 017
`base.html.j2` look (logo, Inter/Tajawal, colours). Signature block:
acknowledgement text, then blank lines "Employee signature", printed name,
"Effective date", "Manager signature", kept together (`break-inside:
avoid`) and preceded by at least the last content block (never alone on a
page). Footer line "Approved in Khaliduo by <name> on <date, time>, version
<n>". Anchors `start-*`/`end-*` like spec 017 so tests can assert no split.

### As built (agent J, backend)
- Extra route `POST /job-descriptions` `{employee_id, job_title, department,
  language?, effective_date?, content, update_job_title?, what_changed?}`:
  HR writes a first Draft for an employee in state `none` (409
  `JD_DUPLICATE_EMPLOYEE` if he already has one).
- `GET /job-descriptions` also takes `not_responded=true` (waiting rows, most
  days first) and returns `total`, `departments` and `rows[]` with `id` (null
  for `none` rows), `employee{id,name,status,archived,teams}`, `state`,
  `version`, `latest_version_id`, `in_force_version(_id)`, `sent_at`,
  `responded_at`, `days_waiting`, `signed_on_paper_on`, `open_requests`.
- `POST /job-descriptions/send` returns `{dry_run, count, skipped:{code:n}}`;
  `dry_run` defaults to true. Drafts needing "What changed" are skipped
  (`JD_WHAT_CHANGED_REQUIRED`), never sent.
- Sending a version closes the job description's open requests (the new
  version answers them); HR can also close one with `PATCH /requests/{rid}`.
- `POST /versions/{vid}/send` takes optional `{what_changed}`.
- `employee_view(db, employee, *, download_base, mark_viewed=False)` is
  read-only; only `GET /employee-portal/job-description` and
  `GET /agent/me/job-description` mark a sent version viewed (once).
  Response also has `job_description_id` and `waiting_for_hr`.
  `documents_for(db, employee, *, download_base)` rows also carry `job_title`
  and `in_force`.
- Approve requires `{content_hash}` (422 `JD_CONTENT_HASH_REQUIRED` when
  missing, 409 `JD_CHANGED` on mismatch). Approve, request changes, send,
  withdraw and draft edits lock the job description then the version and check
  the state after the lock: a second approve gets 409 `JD_NOT_WAITING` with no
  second event or notification.
- `POST /job-descriptions/send` (not dry run) also returns `sent_ids` (job
  description ids sent) and `skipped_ids` `{code: [ids]}`; the web clears only
  the `sent_ids` ticks.
- The automatic reminder is once per sending (dedupe key carries `sent_at`), so
  a withdrawn and re-sent version is reminded again.
- Import confirm claims the preview file atomically (rename) before applying:
  a concurrent second confirm gets 409 `JD_IMPORT_USED`; a used or expired
  token 410 `JD_IMPORT_EXPIRED`. A refusal before anything is created (422/409
  on decisions) puts the preview back so HR can correct and confirm again.
- CSV export neutralises cells starting with `= + - @`, tab or carriage return.
  Tracker: app version = the device row's `agent_version` (body
  `agent_version` only when the row has none); portal: User-Agent, 80 chars.
- Import: an employee whose job description already has a Draft makes the
  confirm fail with 409 `JD_DRAFT_EXISTS` `{indexes}` (nothing created); the
  preview candidates carry `has_job_description`. Decisions left out of
  confirm become Unassigned. Confirm errors: 410 `JD_IMPORT_EXPIRED` (also a
  token from another admin), 422 `JD_IMPORT_EMPLOYEE_INVALID`. Language is
  guessed (`ar` when the title or purpose has Arabic letters).
- Notifications are `TaskNotification` rows (`task_workflow.create_notification`)
  of types `job_description.sent|reminder|approved|changes_requested|edit_requested`
  (no email). Timeline adds `reminder_sent`. Reminder worker runs hourly in
  the API lifespan (`send_due_reminders`).
- Queue rows for section 6: `job_descriptions.queue_rows(db, company_id)`
  (`kind jd_changes|jd_edit`, `summary` = first 160 chars of the comment).
- PDF date/time uses the employee's time zone (there is no company zone).
- Candidates cannot sign in to the portal (401 from `get_current_employee`);
  the service also returns nothing / 404 for them.

## 6. HR queue (agent J backend, agent W web)

`GET /people/queue` (HR/general admin): job description change requests,
edit requests and profile corrections, open first, oldest first:
`[{kind: jd_changes|jd_edit|profile_correction, id, employee:{id,name},
created_at, summary, link}]`. `PATCH /employees/profile-corrections/{id}`
`{status:"done", hr_note?}`.

## 7. Web structure (agent W)

- Employee portal: new tab "Profile" in `EmployeeWorkspace` (`?view=profile`),
  components in `src/features/profile/` and `src/features/job-descriptions/`.
- Admin: People > "Job descriptions" route `_app.people.job-descriptions.tsx`
  (list), `_app.people.job-descriptions.$id.tsx` (detail/editor/timeline),
  `_app.people.job-descriptions.import.tsx`, and People > "Waiting from
  employees" queue route. Profile view for any employee from the Employees
  list (person panel link "Open profile").
- English and Arabic strings, RTL. Same table pattern as the spec 020
  Employees list (one line rows, truncation at the end, filters in the URL).

## 8. Desktop (agent D)

Version `2.0.24`. New renderer views: `assessments` and `profile` in the
TopBar NAV. Strings in `src/i18n/{en,ar}.ts` for the new screens (the rest of
the app stays English); a language toggle on these screens, stored in
localStorage. Main-process IPC (renderer never sees the device token):
`agent:assessments-summary`, `agent:assessments-catalogue`,
`agent:assessments-request-exam`, `agent:assessments-cancel-request`,
`agent:open-exam-window`, `agent:profile`, `agent:profile-update`,
`agent:profile-correction`, `agent:jd-get`, `agent:jd-approve`,
`agent:jd-request-changes`, `agent:jd-request-edit`, `agent:jd-save-pdf`,
`agent:open-portal-assessments`; push `agent:exam-window-state`.

Exam window: `BrowserWindow` with partition `exam-<random>` (not persisted,
cleared on close), `contextIsolation`, `sandbox: true`, no preload,
`webPreferences.devTools: false`, menu removed, `setWindowOpenHandler` deny,
`will-navigate`/`will-redirect` only to the exam origin (derived from
`KHALIDUO_EMPLOYEE_PORTAL_URL` origin), `before-input-event` blocks
Ctrl+P/Ctrl+Shift+I/F12/Ctrl+R? (reload allowed: the exam page survives
reloads), `webContents.on('context-menu')` none, print blocked. The window
key is added only by `session.webRequest.onBeforeSendHeaders` for requests to
the API origin. URL: `<origin>/exam?source=tracker#ticket=<ticket>`. Closing
during an exam asks for confirmation; close/blur/minimise are left to the
page's own exit detection (spec 021). Offline or refused: plain message and
"Ask HR for a code and use the exam link" with the link.

Idle hold: poll `GET /agent/exam-hold` when the heartbeat says
`exam_hold_check` and every 30 s while active. While held: do not show the
idle alert overlay, do not force the window to the front, no update
attention, no tracking-start prompt; idle is still measured and recorded
exactly as today. When the hold ends, if still idle, show the alert. Every
focus-taking window shown during an exam is reported to
`POST /agent/focus-events`.
