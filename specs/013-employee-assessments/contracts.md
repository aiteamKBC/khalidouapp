# 013 — Contracts (Wave 0)

Agents build against this file. Change it only through the lead. Schema
(migration `20261214_000079`, numbered 077 before main's task-points migrations took 077–078) is frozen for Wave 1: **agents never create
Alembic migrations**; if a column is missing, stop and report it to the lead.

All paths are under `/api/v1`. Every route module listed here is already
registered in `app/api/v1/router.py` with
`Depends(require_assessments_enabled)` (404 `ASSESSMENTS_DISABLED` while
`ASSESSMENTS_ENABLED` is false) and `no_store` caching. Responses use the
existing envelope helpers (`success_response` / paged meta) like the HCI routes.
Errors are `ApiError(code, message, status)`; codes listed below are the ones
the UI may branch on.

## 0. Ownership

| Agent | Backend files (own) | Web files (own) |
| --- | --- | --- |
| A Exam backend | `api/v1/assessments_exam.py`, `api/v1/exam_station.py`, `services/assessment_exams.py`, `services/assessment_devices.py`, `services/assessment_station.py`, `services/assessment_results.py`, `services/assessment_mapping.py`, `domain/assessments/levels.py`, `domain/assessments/exam_codes.py` (extend only), `tests/test_assessment_exam*.py`, `tests/test_assessment_station*.py` | — |
| B Open track + tracker | `api/v1/assessments_open.py`, `api/v1/agent_capture_pause.py`, `services/assessment_open.py`, `services/assessment_survey.py`, `services/assessment_notifications.py`, `domain/assessments/survey_anonymity.py` (extend only), `domain/hci/privacy.py`, `services/hci_jobs.py` (purge removal), `tests/test_assessment_open*.py`, `tests/test_assessment_survey*.py`; desktop: `electron/services/capturePause.ts` (+ test) and the smallest possible hook in `main.ts`/`agentApi.ts` | — |
| C Employee + exam device UI | — | `src/features/assessments/{api,queries,model,components}/employee*`, `.../station*`, `src/routes/exam-station.tsx`, the portal tab wiring in `components/employee-workspace/*` (assessments tab only) |
| D HR + leader UI | — | `src/features/assessments/{api,queries,model,components}/admin*`, `src/routes/_app.assessments*.tsx`, sidebar entry already added by lead |
| E Content, import, AI plan | `api/v1/assessments_content.py`, `api/v1/assessments_plans.py`, `services/assessment_bank.py`, `services/assessment_import.py`, `services/assessment_plans.py`, `services/assessment_openai.py`, `schemas/hci_content.py` (item additions below), `domain/hci/scoring.py` (N/A + tables), `scripts/operations/load_assessment_papers.py`, `tests/test_assessment_bank*.py`, `tests/test_assessment_import*.py`, `tests/test_assessment_plan*.py` | — |

Shared, lead-owned: `models/assessments.py`, model columns, migration,
`services/assessment_access.py`, `core/assessment_secrets.py`,
`schemas/assessments.py`, `src/features/assessments/model/contracts.ts`,
`src/features/assessments/api/http.ts`, `router.py`. Agents may **add** new
Pydantic models to their own service/route modules; shared shapes go through
the lead.

## 1. Access (lead, done)

`GET /assessments/access` (admin token) →
`{enabled, is_hr, is_leader, leader_team_ids[], capabilities[]}`.
Capabilities: see `services/assessment_access.py`. HR = `hr` or
`general_admin` with company scope, or Super Admin. Leader = active
`team_owner` with `team_owners` rows. Helpers to use everywhere:
`access_for(db, admin)`, `access.require(...)`, `access.require_team(team_id)`
(404 for other teams), `access.can_edit(instrument)`,
`access.can_view_keys(instrument, version_status)`, `access.can_mark(...)`,
`require_not_author(db, instrument, employee_id)`.

Employee identity = `get_current_employee` (portal token). "Team" for an
employee = active `team_members` rows on active teams; leader scope of a
request = `assessment_exam_requests.team_id` (frozen at request time, the
employee's `primary_team_id` if it is one of his active teams, else his first
active team by name).

## 2. Data rules everyone relies on

- Instruments (`hci_instruments`) gained: `subject_id`, `level` (1–6 or NULL),
  `pass_mark` (default 8.0), `track` (`exam` | `open`), `assessment_kind`
  (`exam` | `reasoning` | `conduct` | `questionnaire` | `staff_survey` |
  `checkin` | `wellbeing`), `time_limit_minutes`, `languages` (`["en"]`,
  `["en","ar"]`), `marker_mode` (`auto` | `human`), `marker_admin_user_id`,
  `author_admin_user_id`, `copied_from_instrument_id`.
- Version lifecycle for the bank: `draft` → (preview) → `published` →
  `retired`. Editing a published test creates a new draft version; publishing
  it retires nothing already started: attempts point at their own
  `version_id` and sealed form.
- **Exam attempts reuse `hci_assignments`** with `track='exam'`,
  `campaign_id=NULL`, `version_id`, `exam_request_id`, `exam_device_id`,
  `attempt_number`. Form/answers/result stay sealed with
  `app.core.hci_private.seal` (purposes `form`, `answers`, `result`).
  `score_total` (0–10, one decimal) and `passed` are plain for prerequisite and
  grid queries; section scores only inside the sealed result. At most one live
  attempt per request (partial unique index, `reset_at IS NULL`).
- Open-track assignments keep using campaigns (`track='open'`).
  `hci_campaigns.purge_after` / `retention_days` are nullable; new campaigns
  set them NULL. **No automatic purge**: B removes the purge step from
  `hci_jobs.maintain`; deletion is an explicit HR/admin action only.
- Pass: `domain.assessments.levels.is_pass(score_total, pass_mark)`;
  availability: `level_state(level, passed_levels, existing_levels)`; total:
  `exam_total(correct, scored)` = 10 × correct / scored, half-up one decimal.
- Codes: `core.assessment_secrets.new_exam_code()`, stored only as
  `exam_code_hash(code, company_id)`; outcome via
  `domain.assessments.exam_codes.redeem_outcome`. TTL 15 min from reveal.
- Anonymous survey: `assessment_survey_responses` columns are pinned by
  `survey_anonymity.RESPONSE_COLUMNS`; participation by
  `PARTICIPATION_COLUMNS`. Write the response and the flag in one
  transaction; never log the payload; never return a response id to the
  client; never order/paginate responses by anything but aggregate output.

## 3. Agent A — exams

Employee portal (`get_current_employee`), module `assessments_exam.py`,
prefix `/employee-portal/assessments`:

| Method & path | Body | Returns |
| --- | --- | --- |
| GET `/catalogue` | — | `ExamCatalogue` |
| POST `/exam-requests` | `ExamRequestCreate` | `ExamRequest` (201) |
| GET `/exam-requests` | `?page` | `ExamRequest[]` paged |
| POST `/exam-requests/{id}/cancel` | `{expected_revision}` | `ExamRequest` |
| GET `/results` | — | `MyResults` |

Errors: `ASSESSMENT_LEVEL_LOCKED` 409, `ASSESSMENT_NOT_ELIGIBLE` 403 (paper not
mapped to any of his teams), `ASSESSMENT_REQUEST_OPEN` 409 (already open),
`ASSESSMENT_AUTHOR_CANNOT_TAKE` 409, `ASSESSMENT_ALREADY_PASSED` 409.

Admin (`get_current_admin` + `access_for`), prefix `/assessments`:

| Method & path | Who | Body | Returns |
| --- | --- | --- | --- |
| GET `/exam-requests` | leader (own teams) / HR | `?stage=leader\|hr\|approved\|closed&team_id&page` | `ExamRequest[]` paged |
| POST `/exam-requests/{id}/leader-decision` | leader of `team_id` | `ExamDecision` | `ExamRequest` |
| POST `/exam-requests/{id}/hr-decision` | HR | `ExamDecision` | `ExamRequest` |
| POST `/exam-assignments` | HR | `ExamDirectAssign` | `ExamRequest[]` (approved, origin `hr_assign`) |
| POST `/exam-requests/{id}/code` | HR | `{expected_revision}` | `RevealedCode` (plain code once; revokes earlier unredeemed code) |
| GET `/exam-sessions` | HR | `?state=waiting\|in_progress\|finished&page` | `ExamSession[]` |
| POST `/attempts/{id}/reset` | HR | `AttemptReset` | `ExamSession` |
| GET `/exam-devices` | HR | — | `ExamDevice[]` |
| POST `/exam-devices` | HR | `ExamDeviceCreate` | `ExamDevice` |
| PATCH `/exam-devices/{id}` | HR | `ExamDeviceUpdate` | `ExamDevice` (disable ends its station sessions) |
| POST `/exam-devices/{id}/pairing-code` | HR | `{expected_revision}` | `{pairing_code, expires_at}` (10 min, one use; re-pair rotates credential) |
| GET `/results/grid` | leader / HR | `?team_id&subject_id` | `ResultsGrid` (members × subject/level; leader only own teams) |
| GET `/results` | HR (all) / leader (own teams, exams only) | `?employee_id&team_id&kind&page` | `AttemptResult[]` |
| GET `/employees/{employee_id}/assessments` | HR; leader if employee in his team (exam scores only) | — | `EmployeeAssessments` (profile tab) |
| GET `/marking` | marker / HR | `?page` | `MarkingItem[]` awaiting human marks |
| POST `/attempts/{id}/marks` | marker / HR | `HumanMarks` | `AttemptResult` (releases result) |
| GET `/team-papers` | HR | `?team_id` | `TeamPaper[]` |
| PUT `/team-papers/{team_id}` | HR | `TeamPapersReplace` | `TeamPaper[]` |

Two-step approval: an employee request starts `pending_leader` when his team
has an active leader admin (`team_owner` with `team_owners` for that team and
`employee_id` ≠ the requester), else `pending_hr`. A leader who requests for
himself goes straight to `pending_hr`. HR approval moves to `approved`. HR
direct assign creates `approved` rows (allowed for team leaders too). Decline
needs a reason (shown to the employee). `completed` after a released result;
a reset moves the request back to `approved`.

Exam station (module `exam_station.py`, prefix `/exam-station`). Every call
carries header `X-Exam-Device: <credential>`; all calls except `/pair` and
`/sign-in` also carry `Authorization: Bearer <station token>`. The station
token is an opaque random token (`kxs_…`) stored hashed in
`assessment_exam_station_sessions`, never a JWT and never accepted by the
portal; the portal token is never accepted here.

| Method & path | Body | Returns |
| --- | --- | --- |
| POST `/pair` | `{pairing_code}` (no device header) | `{device_id, device_name, credential}` once |
| GET `/device` | — | `{device_id, device_name}` (checks credential; 401 `EXAM_DEVICE_UNKNOWN`) |
| POST `/sign-in` | `{email, password}` | `{session_token, employee_name, expires_at}`; ends any earlier open session on this device |
| POST `/sign-out` | — | 204; idempotent |
| POST `/redeem` | `{code}` | `StationExamIntro` (X3); binds code → attempt (not started) |
| POST `/attempt/start` | `{language, expected_revision}` | `StationAttempt` (timer starts now) |
| GET `/attempt` | — | `StationAttempt` (resume; items, saved answers, flags, server_time, deadline) |
| PUT `/attempt/answers` | `{answers, flags, expected_revision}` | `{revision, saved_at, server_time, deadline}` |
| POST `/attempt/submit` | `{answers, flags, expected_revision}` | `{status:'submitted'}` — **never a score** |
| GET `/attempt/figures/{asset_id}` | — | image bytes of an item in this attempt only |

Station errors: `EXAM_DEVICE_UNKNOWN` 401, `EXAM_DEVICE_DISABLED` 403,
`EXAM_SESSION_ENDED` 401, `EXAM_CODE_INVALID` 422 (one message for wrong,
used, revoked, other employee, expired — the UI says "This code can't be used.
Ask HR for a new one."), `EXAM_CODE_LOCKED` 429 after 5 wrong codes in a
session (session ended), `EXAM_ATTEMPT_EXPIRED` 409. Sign-in reuses the portal
password check and its rate limiting; bad credentials → `UNAUTHORIZED` 401.

Timer: server-authoritative `deadline = started_at + time_limit_minutes`; it
never pauses. At the deadline the saved answers are submitted: on the next
station call and by a job (`services.assessment_station.finalize_expired`,
wired into the existing HCI maintenance job loop) so a closed device still
gets its attempt submitted. Auto-scored attempts are scored and released on
submit (`result_released_at = submitted_at`, `score_total`, `passed`,
request → `completed`, notify the employee "Your result is ready", schedule a
plan refresh via `assessment_plans.request_refresh(employee_id, 'result')`).
Attempts with a human part (`marker_mode='human'` or any `free_text` item)
wait in `/marking`.

## 4. Agent B — open track, survey, capture pause

Employee portal, module `assessments_open.py`, prefix
`/employee-portal/assessments`:

| Method & path | Returns |
| --- | --- |
| GET `/open` | `OpenOverview`: open-track assignments (existing `me/assignments` rows) + current survey window state `{window_id, opens_at, closes_at, answered: bool}` + check-in windows |
| GET `/survey/current` | `SurveyForm` (items of the 7 instruments, notice text, teams he may state) or 404 when closed |
| POST `/survey/current/responses` | body `SurveySubmit {answers, team_id?}` → `{answered: true}`; 409 `SURVEY_ALREADY_ANSWERED` |
| POST `/capture-pause` | body `{reason: 'survey'\|'wellbeing', assignment_id?}` (the check-in on screen; each has its own allowance; HR resets it with POST `/assessments/attempts/{id}/pause-time/reset`) → `{paused_until}` (renew every ≤60 s while open; TTL 120 s) |
| DELETE `/capture-pause` | 204 |

Questionnaires, conduct papers, check-ins (PSY, RCL, CPC confidential; MWB
optional and private; PCO quarterly; BFT once) keep the existing
`/hci/me/assignments/*` attempt engine; the player (C) uses those endpoints.

Desktop agent, module `agent_capture_pause.py`, prefix `/agent`
(`get_current_device`): GET `/capture-pause` → `{paused: bool,
paused_until: iso|null}` for the device's employee. The desktop skips
screenshot capture while paused (pure module `capturePause.ts`, `node --test`),
polling at most every 30 s, failing **open to normal capture** after the
server's `paused_until` passes. Tracking time, idle and attendance are
unchanged.

Admin, prefix `/assessments` (HR):

| Method & path | Returns |
| --- | --- |
| GET `/schedule` | open-assessment schedule: survey windows, check-in campaigns, questionnaire/conduct rollouts, with counts |
| POST `/schedule/rollouts` | assign a published questionnaire/conduct paper to all current employees (conduct: per team mapping) |
| PUT `/schedule/survey` | survey settings (versions snapshot, notice text, on/off) |
| GET `/survey/windows` | windows with `response_count` and `participation_count` (no names) |
| GET `/survey/windows/{id}/participation` | HR reminders view: counts only, plus `remind` action — never a list of who did not answer |
| POST `/survey/windows/{id}/remind` | sends reminders to non-participants without revealing the list to HR |
| GET `/survey/insights` | `?window_id&team_id` dimension means by team and company, **no minimum** |
| GET/POST/PATCH `/survey/actions` | H10 actions with owner and due date |
| DELETE `/attempts/{id}` | HR/admin deletes an attempt's answers/results (explicit, audited) |

Notifications: portal list (`TaskNotification`-style existing feed), desktop
(the existing notifications endpoint the agent already polls) and email
(`services.email`). Kinds: `exam_request_submitted` (to leader/HR),
`exam_request_decided`, `exam_result_ready`, `survey_open`, `survey_reminder`,
`checkin_open`, `assignment_open`, `plan_published`. B owns
`services/assessment_notifications.py` with
`notify(db, *, company_id, employee_id|admin_user_id, kind, title, body, link)`;
A and E call it.

## 5. Agent E — bank, import, plans

Admin prefix `/assessments` (module `assessments_content.py`):

| Method & path | Who | Notes |
| --- | --- | --- |
| GET `/subjects`, POST, PATCH `/subjects/{id}` | read: leader/HR; write: HR or leader (spec: "HR or team leaders write the levels") | |
| GET `/bank` | leader/HR | `?search&subject_id&track&kind&state&mine&page` → `BankRow[]` |
| POST `/bank` | leader/HR | `TestCreate` → draft; author = caller |
| GET `/bank/{instrument_id}` | leader/HR | `TestDetail` (versions; items of latest draft or published) |
| PATCH `/bank/{instrument_id}` | `can_edit` | metadata (`TestMetadata`) |
| PUT `/bank/{instrument_id}/draft` | `can_edit` | items; creates a new draft version if latest is published |
| GET `/bank/{instrument_id}/preview` | leader/HR | items exactly as an employee sees them (no keys, no rationale) |
| GET `/bank/{instrument_id}/versions/{version_id}/keys` | `can_view_keys` | else 403 `ASSESSMENT_KEYS_FORBIDDEN` |
| PUT `/bank/{instrument_id}/versions/{version_id}/keys` | `can_edit` and keys visible | |
| POST `/bank/{instrument_id}/publish` | `can_edit` | `{expected_revision}`; validates scoring, problems list must be empty |
| POST `/bank/{instrument_id}/retire` | `can_edit` | |
| POST `/bank/{instrument_id}/copy` | leader/HR | any test → new draft, author = caller (keys copied only if caller may view source keys) |
| POST `/imports/spreadsheet` | leader/HR | multipart xlsx/csv → `{instrument_id, problems[]}` |
| POST `/imports/word` | leader/HR | multipart docx (KBC layout) → `{instrument_id, problems[]}` |
| GET `/imports/template.xlsx` / `.csv` | leader/HR | |

Item additions (JSON only, `schemas/hci_content.py` `ContentItem`):
`passage_id` (refers to `source.passages[{id, text, text_ar}]`),
`table` / `table_ar` `{headers: string[], rows: string[][]}` (≤ 12 cols, ≤ 50
rows, cells ≤ 500 chars), `scale_labels` `{min, max, min_ar, max_ar}`,
`allow_na` (scale; answer value `"na"`, excluded from means), `section`
(display group; scoring still uses rules). Employee projections must pass these
through and never pass keys or rationale.

Plans (module `assessments_plans.py`):

| Method & path | Who |
| --- | --- |
| GET `/criteria?team_id` | leader (own) / HR → current + versions |
| PUT `/criteria/{team_id}` | leader (own) / HR → new version |
| POST `/criteria/{team_id}/reset` | new version with the default text |
| POST `/criteria/{team_id}/test` | `{employee_id, body?}` → plan JSON, **not saved** |
| GET `/plans?team_id&period` | leader (own) / HR |
| POST `/plans/generate` | `{employee_id}` on demand |
| GET/PUT `/plans/{id}` | leader edits (items stored in `hci_development_actions`) |
| POST `/plans/{id}/publish` | leader/HR → employee and HR see it |
| GET `/employee-portal/assessments/plan` | employee: latest published plan, without `note_for_team_leader` |
| PUT `/employee-portal/assessments/plan/language` | `{language: en\|ar\|both}` |

`services/assessment_openai.py`: one function
`complete_json(system, user, *, schema) -> dict`, reads
`settings.openai_api_key.get_secret_value()`, `openai_plan_model`,
temperature, timeout; never logs prompts, responses or the key. Tests fake it.
Validation, retry-once, error state, and server-side dropping of
unavailable/locked exams follow `development-plan-prompts.md`. Monthly run
on the 1st via the existing HCI jobs loop.

Loader: `scripts/operations/load_assessment_papers.py` — dry-run by default,
`--apply` only with an explicit local database URL that is not
`backend/.env`'s; never prints answer keys.

## 6. Web contract

`src/features/assessments/model/contracts.ts` (pure types, lead-owned) holds
every response type named above. `src/features/assessments/api/http.ts`
re-exports the existing admin client (`apiFetch`, `apiFetchWithMeta`) and the
employee-portal client so feature adapters stay thin. The exam station uses
its own client in `api/station.ts` (C): credential from `localStorage`
key `khaliduo.examDevice`, station token in memory only (never storage).

Routes: employee screens live in the portal's "My assessments" tab
(`/employee`); the station is `/exam-station` (no admin shell, full screen);
admin screens are `/_app.assessments.*` (`/assessments`, `/assessments/requests`,
`/assessments/sessions`, `/assessments/devices`, `/assessments/bank`,
`/assessments/bank/$instrumentId`, `/assessments/import`,
`/assessments/marking`, `/assessments/schedule`, `/assessments/results`,
`/assessments/insights`, `/assessments/settings`, `/assessments/plans`).
The sidebar entry shows when `GET /assessments/access` says `enabled` and
the user is HR or a leader.

## 7. As built (Wave 2 reconciliation)

The backend as merged is the source of truth; where sections 3 to 6 differ,
this section wins. Field names below are what the screens rely on.

**Common.** Paged lists carry `meta {page, page_size, total, total_pages}`.
Stale writes return 409 `HCI_REVISION_CONFLICT`. Every route is behind
`ASSESSMENTS_ENABLED` (404 `ASSESSMENTS_DISABLED`) and `no-store`.

**Exams (A, aligned by F/G).**
- Portal request body `{instrument_id, note, request_key}` (idempotent key).
- Code reveal returns `{code, expires_at, employee_name, exam_title, request_revision}`.
- Exam sessions `state` is `waiting | in_progress | awaiting_marking | released`;
  `resets[{at, by|null, reason}]` also lists system voids (by = null).
- Station: sign-in `{session_token, employee_name, expires_at, attempt_id}`;
  redeem/intro add `exam{title, code, subject, level}` and `start_by`; the
  attempt view carries `exam` and `start_by` too. `EXAM_ATTEMPT_VOIDED` (409)
  when a redeemed attempt was not started within 15 minutes.
- The wrong-code count is durable (`assessment_exam_station_sessions.failed_redemptions`).
- Attempts store the pass mark at start (`packet.pass_mark`).
- `GET /assessments/employees/{id}/assessments` adds `plan` (HR, or a leader
  of the plan's team) and `open_assessments[].kind` (HR only).
- `GET /assessments/results` (HR) also lists identified open-track papers
  (questionnaire, conduct, reasoning) with `track: "open"`; leaders see exams only.
- `GET /assessments/markers` → `[{id, name, role}]`.

**Open track and survey (B, aligned by F/G).**
- `GET /assessments/schedule`, `GET|PUT /assessments/schedule/survey`,
  `POST /assessments/schedule/rollouts`, `/assessments/survey/windows[/{id}/participation|remind]`,
  `/assessments/survey/insights` (409 `SURVEY_WINDOW_OPEN` until closed),
  `/assessments/survey/actions`, `DELETE /assessments/attempts/{id}` (HR).
- Portal: `/employee-portal/assessments/open`, `/survey/current[?language]`,
  `/survey/current/responses`, `/survey/current/figures/{asset_id}`,
  `POST|DELETE /capture-pause`. Agent: `GET /agent/capture-pause`.

**Bank and plans (E, aligned by F).**
- Test detail uses `current_version`, versions `sequence/label/keys_ready`,
  `copied_from_instrument_id`, `marker{id,name}`, `can_view_keys`.
- Keys at `/assessments/bank/{id}/versions/{vid}/keys` (`answer_keys`).
- Images at `/assessments/bank/{id}/images`; imports at
  `/assessments/imports/spreadsheet|word` and `template.xlsx|csv`.
- Plan `error_code` values are lowercase (`not_configured`, `timeout`,
  `http_error`, `invalid_json`, `invalid_output`, `no_owner`, `no_employee`).
- Portal plan: `GET /employee-portal/assessments/plan`, `PUT .../plan/language`.

**Desktop notifications (H).** `GET /agent/assessment-notifications?cursor=`
→ `{items[{id, notification_type, title, message, created_at}], cursor, has_more, server_time}`,
own employee only, at most 20, last 24 hours on first call.

**Operations.** Survey windows, scheduled notifications and queued plans move
only when the existing supervised worker runs (`python -m app.jobs.hci`).
Exam deadlines and unstarted-code voids also run lazily on the next read.
