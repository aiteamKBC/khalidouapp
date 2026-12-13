# Contract: live survey, AI survey reading, and "Who is this for?" assignment rules

Owner request of 13 Dec 2026, parts A, B and C (part D was withdrawn by the
owner: do not touch the employee player, the importer or the exam-device
screens for it). Lead wrote Wave 0; agents build on it. Agents never create
Alembic migrations: schema changes come back to the lead.

## 0. Guardrails (all parts)

- Work only in your worktree and branch. No push, no merge, no deploy, never
  `backend/.env`, never a non-loopback database. No secrets, employee data or
  answer keys in Git or logs.
- **Write tests, do not run them.** Do not run pytest, `npm test`, `node --test`,
  Playwright or the quality gate. You may run: the web type check
  (`node node_modules/typescript/bin/tsc --noEmit` in `frontend/admin-dashboard`),
  eslint/prettier on files you changed, `ruff check` / `ruff format` on Python
  you changed, `python scripts/check_architecture.py`, and
  `python -c "import app.main"` from `backend` with `backend/.venv`.
- Clean Architecture: domain code pure; routes authenticate, validate and
  delegate; services own use cases and scoped SQL (always `company_id`);
  bounded pages; no per-row queries. React views use feature query/action
  adapters (TanStack Query) and lazy, bounded requests.
- Everything stays behind `ASSESSMENTS_ENABLED` (candidates behind
  `CANDIDATES_ENABLED`).
- Access is enforced on the server. HR and General Admin: everything. Team
  leader: only tests he wrote, only people in teams he leads, never
  candidates (owner decision 13 Dec: candidates are HR only), never
  "Everyone". The author of a test is never assigned it. Candidates never see
  any result.
- UI: load and follow the `frontend-design:frontend-design` skill before writing
  any screen. Match the existing assessments admin screens
  (`frontend/admin-dashboard/src/features/assessments/components/admin`,
  `assessments-admin.css`, `AdminParts.tsx`). Empty, loading and error states;
  no fake zeroes. Sentence case, plain words. English only for admin screens
  (as today).

## 1. Wave 0 (done by the lead)

- Migration `20261214_000082_live_survey_insights`: copies any waiting survey
  answers into `assessment_survey_responses` (same id), drops
  `assessment_survey_pending_responses`, creates `assessment_survey_readings`.
- Migration `20261214_000083_assignment_rules`: creates
  `assessment_audiences`, `assessment_assignment_rules`,
  `assessment_rule_grants`; adds per-test `approval_mode`, `level_order`,
  `max_attempts`, `retake_wait_days`, `prerequisite_instrument_id`,
  `result_release` to `hci_instruments`; `rule_id`, `due_at` to
  `assessment_exam_requests`; `rule_id`, `result_held_at` to
  `hci_assignments`; converts team mappings, direct assignments and
  rollouts into rules (see the migration docstring); drops
  `assessment_team_papers`. One Alembic head: `20261214_000083`.
- Models in `app/models/assessments.py`, `hci_content.py`, `hci_delivery.py`.
  `AssessmentTeamPaper` and `AssessmentSurveyPendingResponse` are still
  defined only so the app imports; agent A deletes the second, agent B the
  first, together with every use.
- Setting `OPENAI_SURVEY_MODEL` (`settings.openai_survey_model`), empty by
  default = "not configured". Same key, base URL and client
  (`app/services/assessment_openai.py`) as plans.
- Request schemas at the end of `app/schemas/assessments.py`:
  `SurveyCloseNow`, `AudienceChoice`, `RuleTiming`, `RuleCreate`,
  `RuleUpdate`, `RuleStatusChange`, `AudiencePreview`, `SavedAudienceInput`,
  `SavedAudienceUpdate`, `TestLimits`.
- Audience engine (shared, the lead owns it; agents call, never fork it):
  - `app/domain/assessments/audience.py`: `parse`, `check_leader_scope`,
    `describe` (one-phrase summary), the shape and every condition type.
  - `app/services/assessment_audience.py`: `query`, `count`, `contains`,
    `matching`, `batches`, `people`, `resolve`, `check_scope`,
    `parse_or_422`, `describe`, `Scope`. Staff = status `active`;
    candidates = status `candidate` with no outcome; a leader `Scope` is
    intersected with his teams' members and never returns candidates;
    `exclude_ids` drops the author. If you need a change here, ask the lead.

## 2. Part A — live staff-survey results (agent A)

Owner decision 13 Dec: survey insights are live.

- `submit` writes the response straight to `assessment_survey_responses`.
  The participation flag and the response are written in **two separate
  transactions** (participation first, committed; then the response in its
  own transaction), with no shared id or timestamp. If the second commit
  fails, delete the participation flag in a third transaction and return an
  error so the employee can retry (never leave a flag with no answer; never
  store an answer with no flag). Keep "answered this month" and the 409 on a
  second answer. Keep `survey_anonymity.assert_anonymous_payload`.
- Delete `move_pending`, the holding-table model and every use. `tick` closes
  windows as before (no moving). Keep: window opens on the 10th for seven days;
  no minimum group size.
- `GET /api/v1/assessments/survey/insights?window_id=&team_id=` works for
  open AND closed windows. Default window: the open one, else the latest
  closed one. Response adds:
  `status` (`open`|`closed`), `opens_at`, `closes_at`, `as_of` (server time
  of this computation, the "last updated" time), `eligible_count`,
  `participation_count`, `response_count`. Company figures, per-team figures
  and response counts as today. The screen has a Refresh button and polls
  every 60 s while the window is open and the tab is visible.
- `POST /api/v1/assessments/survey/windows/{window_id}/close` body
  `{"confirm": true}`, HR only: sets `closes_at` to now and status
  `closed`, audits `assessment_survey_closed_early`, queues a reading with
  trigger `close`. 409 if not open.
- Badge on the insights page and the survey schedule: Open (closes …) or
  Closed (closed …), and "N answered of M eligible".
- Notice (default text, English and Arabic, in `app/domain/assessments/arabic.py`
  and wherever the English default lives) must say, in plain words:
  no name or employee ID is stored with the answers; HR can see the results
  as soon as you submit; in a small team or when few people have answered,
  your answers may be recognisable. The rule that refuses notice text
  promising anonymity stays; the reminder/open notification bodies must not
  contradict the notice.
- Tests: rewrite `e2e/tools/test_survey_unlinkable_postgres.py` so it no
  longer claims xmin/order unlinkability. Replace it with a PostgreSQL test
  of what still holds: participation and response rows are written by
  different transactions (different xmin), the response table has no
  employee/device/IP/session/timestamp column, and the participation table
  has no response reference or timestamp. Name it
  `test_survey_storage_postgres.py`, update `e2e/tools/postgres_contracts.py`,
  and say plainly in your report which guarantee was removed.

## 3. Part B — AI reading of the survey (agent A)

Pattern: `E:\Kent\LMS_v2\Communication_Centre\backend\callcentre\satisfaction_insights.py`
(read it; do not copy its data model).

- New service `app/services/assessment_survey_reading.py`; pure figure and
  validation code in `app/domain/assessments/survey_reading.py`.
- Figures computed in code only: per dimension the company mean and response
  count; per team (teams named by respondents) the mean and count per
  dimension; change against up to six earlier closed windows (company mean
  per dimension per window, with period). Dimensions are labelled with the
  instrument code and dimension name. Round means to one decimal.
- Sent to OpenAI: ONLY those figures, team names and dimension labels. No
  individual responses, no names, no employee ids, no window ids. Use
  `assessment_openai.complete_json` with `settings.openai_survey_model`
  (extend the client to take a model argument; plans keep
  `openai_plan_model`). `configured()` for the survey checks the survey model.
- The AI returns JSON with exactly: `summary` (≤ 600 chars),
  `strengths`, `concerns`, `team_differences`, `changes` (each a list of at
  most 6 points `{title ≤ 80, detail ≤ 400, dimensions: [keys], teams: [names]}`),
  `actions` (at most 5 `{title, detail, priority: high|medium|low, dimensions, teams}`).
  Validation: unknown fields or wrong types → the whole reading is
  `error` (`invalid_reply`). A point that cites no dimension, or cites a
  dimension or team not in the input, is dropped (count `dropped`). A point
  whose text contains a number not present in the input figures (compare
  normalised numbers: integers and one-decimal values; allow 1–10 scale
  words like "out of 10") is dropped. Store the validated result and the
  `response_count` per cited dimension/team for display.
- Runs only from the worker (`app/jobs/hci.py` → company maintenance), never
  in a web request: automatically at most once an hour while the open
  window's response count has changed since the last reading; once when a
  window closes (trigger `close`); and when HR presses "Analyse again"
  (`POST /api/v1/assessments/survey/windows/{id}/reading`, HR only, at most
  once a minute, returns 202 with the queued reading). Skip when the
  fingerprint of the figures equals the last ready reading's. Use a row lock
  or skip-locked claim so two workers never read the same window at once.
- `GET /api/v1/assessments/survey/windows/{id}/reading` (HR, and whoever
  may see insights today): `{state, trigger, generated_at, response_count,
  model, result, error_code, configured, low_data, responses_since}`.
  `low_data` when fewer than 5 responses were read. `responses_since` =
  current response count minus the reading's.
- Screen: above the tables, a card labelled as written by AI, with when it was
  generated, how many responses it covered, the response counts each point
  rests on, a clear state when OpenAI is not configured or failed, a "based
  on very little data" note when `low_data`, and "Analyse again". Each
  action has "Create action", which opens the existing survey action form
  pre-filled (title, description, dimension, team when one team is cited);
  HR still picks owner and due date.

## 4. Part C — assignment rules (agent B backend, agent C frontend)

### Behaviour

- **Delivery.** `on_request`: the test appears in the person's catalogue
  (exams: the exam catalogue; open-track papers: a new "Available" list in
  My assessments, starting one creates the attempt). `assigned`: given
  directly, in the person's to-do, optional due date. Assigned exam-device
  tests create `approved` requests (HR or General Admin as the assigner) so
  HR only has to reveal codes; when a team leader assigns an exam-device
  test the requests start at `pending_hr`.
- **Approval per test** (`hci_instruments.approval_mode`): `none`,
  `leader`, `hr`, `leader_then_hr` (default; today's behaviour). Applies to
  requests made by people. A team with no leader skips the leader step. A
  leader requesting for himself skips himself. A team leader can never set
  `none` or `leader` on an exam-device test.
- **Timing.** `available_from` / `available_until` limit when a rule offers
  or gives the test. Due date: `due_at` (fixed) or `due_days` after the
  grant. Reminders: `remind_days_before` days before due, and once when
  overdue if `remind_overdue` (employees only; never candidates; deduped
  per grant).
- **Repeat.** `once`; `every_months` (a new cycle every N months; cycle key
  `YYYY-MM`); `on_join_company` (people whose start date is after the rule
  was created; implies matching later); `on_team_change` (a person who joins
  or moves into a team the audience names; cycle key = the membership id);
  `after_pass` (after the person passes `after_pass_instrument_id`; cycle
  key = that attempt id). `include_future`: people who start matching later
  are given the test by the worker.
- **Limits** (per test): `max_attempts` (submitted, non-reset attempts),
  `retake_wait_days` after the last submitted attempt, `level_order`
  on/off (off: no level locking for this test), `prerequisite_instrument_id`
  (must have passed it), `result_release` `automatic` or `hr_review`
  (`hr_review`: the result is computed but `result_held_at` is set and
  `result_released_at` stays NULL until HR releases it from Results; the
  employee sees "Result waiting for HR review").
- **Ending** a rule stops new grants and on-request availability; it never
  deletes or cancels a request, attempt or result. Pause/resume likewise.
  Every create, edit, pause, resume, end and duplicate is audited
  (`assessment_rule_*`).
- **Bigger than 50 or Everyone**: create/update returns
  `409 ASSESSMENT_RULE_CONFIRM` with `details.count` unless
  `confirm_count` equals the current count.
- **Staff survey** always goes to everyone; it is not a rule and cannot be
  narrowed. The Assignments list shows it as a fixed, read-only row.
  Other identified questionnaires take any audience.
- **Never** assign to archived, deleted, inactive or not-hired people (the
  audience engine guarantees this) or to the author.
- **Worker** (`app/jobs/hci.py` → company maintenance): bounded batches;
  processes rules with `next_run_at <= now` (assigned delivery, repeats,
  `include_future`, availability start), reminders and overdue notices;
  updates `reached_count` and `last_evaluated_at`. A web save of an assigned
  rule delivers to the current audience in the same request only up to 200
  people; beyond that it sets `next_run_at = now` and the worker continues.
- **Hidden questions**: the bank's "tests he can be given" for a leader is
  now "tests with an active rule whose audience contains his employee id".
- **Mapping**: `assessment_mapping` and the team-papers endpoints go; the
  Access & mapping screen becomes an overview of rules by team (read and
  edit through the rule editor). Bank `target_team_ids` on create still
  works by creating an `on_request` rule for those teams. The old open
  rollout and direct-assign endpoints become thin wrappers that create rules
  (keep their paths and response shapes so nothing else breaks).
- **Candidates**: the candidate page's "add exams" creates or extends a rule
  with source `candidate` and a `people` audience; HR only.

### Endpoints (prefix `/api/v1/assessments`)

| Method and path | Who | Body / query | Returns |
|---|---|---|---|
| `GET /rules` | HR, leader (own tests) | `status`, `instrument_id`, `source`, `search`, `page`, `page_size` (≤ 100) | `{items: Rule[], total, page, page_size, fixed: FixedRow[]}` |
| `POST /rules` | HR, leader | `RuleCreate` | `Rule` (201) or 409 confirm |
| `GET /rules/{id}` | HR, leader (own test) | | `Rule` |
| `PUT /rules/{id}` | as above | `RuleUpdate` | `Rule` or 409 confirm / revision conflict |
| `POST /rules/{id}/status` | as above | `RuleStatusChange` | `Rule` |
| `POST /rules/{id}/duplicate` | as above | `{request_key}` | `Rule` (new, status `paused`) |
| `POST /audiences/preview` | HR, leader | `AudiencePreview` | `{count, phrase, people: {total, page, page_size, items: [{employee_id, name, kind, email|null}]}}` |
| `GET /audiences` | HR, leader | | `{items: [{id, name, phrase, definition, revision}]}` (leader: only ones valid for his scope) |
| `POST /audiences` | HR | `SavedAudienceInput` | saved audience |
| `PUT /audiences/{id}` | HR | `SavedAudienceUpdate` | saved audience |
| `DELETE /audiences/{id}` | HR | `?expected_revision=` | 204 (archives; rules keep their copy) |
| `GET /audiences/options` | HR, leader | | `{teams: [{id, name}], job_titles: [], seniorities: [], stacks: [], positions: []}` (leader: his teams only, no positions) |
| `GET /teams/{team_id}/tests` | HR, leader of that team | | `{items: [{rule: Rule, reason: str, members_reached: int}]}` |
| `GET /people/{employee_id}/rules` | HR, leader of a team the person is in | | `{items: [{rule: Rule, state: str}]}` |
| `PATCH /bank/tests/{id}/limits` | HR; leader on his own test (not `none`/`leader` approval on exam track) | `TestLimits` | the test detail as today plus `limits` |

`Rule` JSON:

```json
{
  "id": "uuid", "revision": 1, "status": "active|paused|ended", "source": "manual|team_mapping|direct|rollout|candidate",
  "instrument": {"id": "uuid", "code": "VER", "title": "Verbal reasoning", "track": "exam|open", "kind": "exam", "approval_mode": "leader_then_hr"},
  "audience": {"include": [], "exclude": []}, "saved_audience": {"id": "uuid", "name": "All coaches"} ,
  "audience_phrase": "Sales and Support, except team leaders",
  "delivery": "on_request|assigned",
  "available_from": null, "available_until": null, "due_at": null, "due_days": null,
  "remind_days_before": null, "remind_overdue": false,
  "repeat": "once", "repeat_months": null, "after_pass_instrument": {"id": "uuid", "code": "X", "title": "..."},
  "include_future": false,
  "reached_count": 12, "completed_count": 4, "overdue_count": 1, "last_evaluated_at": "iso|null",
  "created_by": "Name", "created_at": "iso", "updated_at": "iso",
  "can_edit": true
}
```

`saved_audience` and `after_pass_instrument` are `null` when unset.
`FixedRow`: `{kind: "staff_survey", title, audience_phrase: "Everyone", delivery: "assigned", timing: "Opens on the 10th for seven days, every month", reached_count, completed_count}`.
Bank list items gain `audience_phrase` (active rules joined with "; ",
"Not assigned" when none). Test detail gains `limits` (the six fields) and
`rules: Rule[]` (bounded, 50).

Error codes: `ASSESSMENT_AUDIENCE_INVALID` 422, `ASSESSMENT_AUDIENCE_FORBIDDEN`
403, `ASSESSMENT_RULE_CONFIRM` 409 (`details.count`), `HCI_REVISION_CONFLICT`
409 as elsewhere, `ASSESSMENTS_NOT_FOUND` 404.

### Screens (agent C)

- **Test editor → "Audience and delivery" section**: lists the test's rules;
  "Add audience" opens the rule editor with defaults (exam: available on
  request to chosen teams; open-track: assigned to chosen teams). Simple by
  default: who (teams, people, everyone, saved audience), how (on request /
  assigned + due date). "More options" folds away exceptions, attribute
  conditions, "and"/"or" parts, timing, repeat, reminders, "match later".
  Per-test limits (approval, attempts, wait, level order, must first pass,
  result release) in the same section under "Rules for taking this test".
- **Rule editor**: live "This reaches N people" (debounced preview), "See the
  list" (paged dialog), save-as audience (HR), confirmation dialog with the
  count before saving when > 50 or Everyone.
- **Assignments screen** (`/assessments/assignments`, new section in the
  Assessments navigation for HR and leaders): every rule with test, audience
  phrase, delivery, timing, reached, completed, overdue; filters (status,
  delivery, search); pause, resume, end (confirm; says results are kept),
  duplicate, edit. Fixed staff-survey row first.
- **People page** (`/people` and/or `/employees`): tick employees or use the
  current filter, then "Assign tests" (choose a test, delivery, due date) →
  `POST /rules` with a `people` audience.
- **Person page** (employee profile Assessments tab): "Assign a test"
  directly, and the rules reaching this person.
- **Team page** (`/teams/$teamId`): "Tests for this team" from
  `GET /teams/{id}/tests`, with the reason phrase.
- **Access & mapping**: an overview of the same rules by team (teams × tests
  with the delivery), editing through the rule editor; no separate save.
- **Bank list**: the audience phrase per test.
- Leaders see only their own tests' rules, only their teams, no Everyone,
  no candidates; the screens hide what the server would refuse.

## 5. Ownership

| Area | Agent |
|---|---|
| `assessment_survey.py`, new `assessment_survey_reading.py`, `domain/assessments/survey_reading.py`, `assessment_openai.py` (model argument), survey routes in `api/v1/assessments_open.py`, `app/jobs/hci.py` survey-reading hook, `arabic.py` notice texts, survey notice default, InsightsPage/survey schedule UI + their queries/types, survey tests, the Postgres survey test | A |
| New `assessment_rules.py` (CRUD, preview, saved audiences, options, team/person views), new `assessment_delivery.py` (grants, worker, repeats, reminders), new `api/v1/assessments_rules.py` + router registration, changes in `assessment_exams.py`, `assessment_open.py` (rollout wrapper, Available list), `assessment_bank.py`, `assessment_access.py`, `assessment_plans.py`, `assessment_results.py` (hr_review hold and release), `assessment_candidates.py` (add exams), deleting `assessment_mapping.py` and its routes, `hci_jobs.py` rules hook, backend tests for all of it, `contracts.ts`/types for rules **only in** `model/assignments.ts` (new) | B |
| Every part C screen listed above, `model/assignments.ts` consumer queries/actions (`queries/assignments.ts`), navigation entry, frontend tests (`assignments.test.ts`) | C |

Agent B and C share `frontend/admin-dashboard/src/features/assessments/model/assignments.ts`:
agent C writes it from this contract; agent B does not touch frontend files.
Agent A touches `app/jobs/hci.py` / `hci_jobs.py` only to add one call; agent
B likewise; keep both additions to a single line each so the lead can merge.
