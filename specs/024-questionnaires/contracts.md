# Spec 024 contracts

Every route is under `/api/v1`, uses the `success_response` envelope, `no_store` and
`require_assessments_enabled`. `HR` = `access.require_hr()` (HR and General Admin with company
scope, super admin). Months are `"YYYY-MM"` strings in the company timezone
(`active_catalog(...)["configuration"]["scheduling"]["timezone"]`). Times are ISO UTC. Errors use
`ApiError(code, message, status, details)`. Messages are simple English; the web translates codes.
If a shape must change, edit this file, add a line under "Changes" and tell the agents using it.

Models: `app/models/questionnaires.py`, plus columns on `hci_instruments` (`family`,
`family_group`, `ai_excluded`), `assessment_assignment_rules.schedule_id`,
`assessment_company_settings` (care + quality) and `assessment_survey_actions` (`period`,
`instrument_id`, `finding_dimension`). Migrations 000110 to 000113. **Agents never add
migrations or change models; ask the lead.**

Rounding: scores and means shown to one decimal, half up. A missing value is `null`, never 0.

## 1. Schedules and assignment

Schedule object:

```
{id, name, status: active|paused|ended, audience, audience_phrase, is_everyone,
 open_day 1-28, open_days 1-27, repeat: once|every_months, repeat_months|null,
 first_month, last_month|null, remind_days_before|null, remind_overdue,
 next_opens_at|null, next_closes_at|null, reached_count, question_count,
 tests: [{rule_id, instrument_id, code, title, item_count, once: bool, status}],
 can_edit, revision}
```

| Route | Body / answer |
| --- | --- |
| `GET /assessments/schedules` | `{items: [Schedule], timezone}` (leader: only his own) |
| `POST /assessments/schedules/preview` | body as POST; `{count, needs_confirmation, refused, skipped, to_publish: [{instrument_id,title}], windows: [{period, opens_at, closes_at}] (next 3)}` |
| `POST /assessments/schedules` 201 | `{name, audience, open_day, open_days, repeat, repeat_months, first_month, last_month, remind_days_before, remind_overdue, tests: [{instrument_id, once}] (1-20), publish_ready, confirm_count, request_key}` -> `{schedule|null, refused, skipped, published: [instrument_id]}` |
| `PUT /assessments/schedules/{id}` | same without tests/request_key, plus `expected_revision` -> Schedule |
| `POST /assessments/schedules/{id}/tests` | `{tests, publish_ready, expected_revision}` -> as POST |
| `POST /assessments/schedules/{id}/tests/{instrument_id}/remove` | `{expected_revision}` -> Schedule (ends the rule; answers stay) |
| `POST /assessments/schedules/{id}/status` | `{status, expected_revision}` -> Schedule |
| `GET /assessments/schedules/calendar?month=` | HR sees all, a leader his own: `{month, timezone, openings: [{schedule_id, name, opens_at, closes_at, test_count, question_count, people_count, tests:[{code,title,item_count}]}], weeks: [{start, end, max_questions, groups: [{questions, people}]}], people: [{employee_id, name, team_name, weeks: [int]}]}` weeks run Monday to Sunday and are clipped to the month |
| `GET/PUT /assessments/settings/care` HR | `{support_contact, care_protocol, complete}` |
| `PATCH /assessments/bank/tests/{instrument_id}/family` HR | `{family, family_group, ai_excluded, expected_revision}` -> `{family, family_group, ai_excluded, ai_excluded_locked, revision}`; also returned on the bank test detail, list rows carry `family` |

`refused: [{instrument_id, title, reason, code, problems: [str]}]`; codes `not_found, not_yours,
archived, staff_survey, draft_not_ready, unpublished, care_missing`.
`skipped: [{instrument_id, title, reason, code: "already_assigned", rule_id}]`.

`POST /assessments/rules/bulk-assign[/preview]` gains `everyone: bool` (HR only), `team_ids`,
`publish_ready`. Preview adds `skipped`, `to_publish`, `needs_confirmation`. Save answers
`{rules, refused, skipped, published}` and never fails as a whole because one test is refused
(422 `ASSESSMENT_BULK_NOTHING` with the lists only when nothing could be assigned).

Engine: a rule with `schedule_id` takes its window from the schedule. Cycle = the window's month,
anchored on `first_month`; delivered from `opens_at` to `closes_at`; due = `closes_at`;
Everyone/teams audiences include people who join while a window is open or before the next one.
Rules with a schedule cannot be edited one by one (409 `ASSESSMENT_RULE_IN_SCHEDULE`). Duplicate
check and creation run with the instrument rows locked. `open_schedule.CHECKIN_CODES` no longer
sets any window; the pause and the notice for check-ins stay.

People tab: `_visible_instrument` lets HR open an instrument labelled anonymous when at least one
campaign of it was delivered with names; only those campaigns' rows are listed.

## 2. Snapshots (service `assessment_periods.py`)

- `record_submission(db, assignment)`: called in the submit transaction inside a savepoint; a
  failure marks the period `needs_recompute`, never the submission.
- `forget_attempt(db, attempt)`: on withdraw and HR deletion.
- `run_due(db, company_id, now)`: worker step; fills missing snapshots (this is the December
  backfill), recomputes marked months, freezes months that ended. Bounded.
- `effective_teams(db, company_id, employee_ids) -> {employee_id: (team_id|None, name)}`:
  primary team when it is an active membership, else first active team by name, else none.
- Quality flags: `too_fast`, `same_answer` (8 or more scale items, one value).

| Route (HR) | Answer |
| --- | --- |
| `GET /assessments/team-placement` | `{total, set_count, items: [{employee_id, name, teams: [{id,name}], primary_team_id|null, effective_team: {id,name}|null, issue: no_team|several_teams|no_primary}]}` only people with an issue |
| `PUT /assessments/team-placement/{employee_id}` | `{team_id}` (one of his active teams) |
| `POST /assessments/team-placement/apply-single` | sets the primary team of everyone with exactly one active team; `{updated}` |
| `GET/PUT /assessments/settings/quality` | `{min_seconds_per_question, straight_line_items: 8}` |

## 3. Company insights (HR; service `assessment_company_insights.py`)

`GET /assessments/company-insights?period=&compare=&variant=all|clean`

```
{periods: [{period, frozen}] newest first, period, compare|null, frozen, as_of, variant,
 flagged_count, small_group_below: 3,
 tests: [{instrument_id, code, title}],
 dimensions: [{key, instrument_id, code, name, scale_min, scale_max}],      key = "<instrument_id>:<name>"
 teams: [{key, name}],                                                      key = scope_key
 company: {key: Cell}, by_team: {team_key: {key: Cell}},
 trend: [{period, company: {key: {mean, count}}, teams: {team_key: {key: {mean, count}}}}] oldest first, up to 12 months,
 participation: [{period, rows: [{team_key, name, assigned, submitted}]}],  company row has team_key "company"
 movers: {rises: [{team_key|"company", key, change, mean, count}], falls: [...]} up to 5 each}
Cell = {mean, count, low, middle, high, small: bool, previous_mean|null, change|null,
        matched_count, matched_change|null, matched_available: bool}
```

`variant=clean` leaves flagged answers out. `small` = count below 3. No name, no id of a person, no
individual score and no list of who answered is ever in the answer. Company-family tests only.

| Route (HR) | Body / answer |
| --- | --- |
| `GET /assessments/company-insights/actions?period=` | `[Action + {progress: {then, now, now_period, change}|null}]` |
| `POST /assessments/company-insights/actions` | `{period, instrument_id, dimension, team_id|null, title, description, owner_admin_user_id, owner_name, due_date}`; `PATCH .../actions/{id}` as the survey action update |
| `GET /assessments/company-insights/reading?period=&team_id=&language=` | Reading |
| `POST /assessments/company-insights/reading` | `{period, compare, team_id|null, language}` -> Reading (queued) |

Reading: `{state: none|queued|working|ready|error|not_configured, language, stale, generated_at, error_code,
result: {summary, changes: [{text}], stands_out: [{text}], watch: [{text}]}|null}`.

## 4. Own results (service `questionnaire_results.py`, one function `own_view`)

Same payload from `GET /employee-portal/assessments/questionnaires` (portal),
`GET /agent/me/assessments/questionnaires` (device token, bound employee) and
`GET /assessments/people/{employee_id}/questionnaires` (HR; leader 403).

```
{schema: 1, language, period,                                       current month
 results: [{attempt_id, instrument_id, code, title, title_ar, family, group, submitted_at, period,
            topics: [{name, score, scale_min, scale_max}]}] newest first,
 trends: [{instrument_id, title, title_ar, family, group,
           topics: [{name, scale_min, scale_max, points: [{period, score}], change|null}],
           stopped_after|null}],                                    two or more months
 statistics: {completed_this_month, due_this_month, months_in_a_row,
              highest: Topic|null, lowest: Topic|null, rise: Move|null, fall: Move|null},
 profile: {personality|null, interests|null, aspiration|null, orientation|null},   each {title, title_ar, submitted_at, topics}
 analysis: {state: none|waiting_for_answers|queued|working|ready|error|not_configured, generated_at, period,
            languages: [..], bodies: {en|ar: Body}},
 notices: [{code, period|null}], hidden: ["wellbeing"] (HR view without the well-being grant)}
Topic = {title, title_ar, name, score, scale_min, scale_max}; Move = Topic + {previous, change}
Body = {overview, strengths: [str], working_style, suits_him: [str], growth_areas: [str], next_steps: [str], changes}
```

Never in the payload: another person, any team or company figure, answers, keys. Highest, lowest,
rise and fall compare topics on the same 1 to 10 footing and leave out `ai_excluded` tests.
Profile roles come from the test's own dimensions and `family_group`, see the service.

| Route | Who |
| --- | --- |
| `POST /assessments/people/{employee_id}/analysis` | HR: queue a new analysis -> `analysis` |
| `GET /assessments/ai-criteria/{personal\|team}` | HR: `{kind, default_body, current: {version, body, author, created_at, is_default}, versions}` |
| `PUT /assessments/ai-criteria/{kind}` `{body}`; `POST .../{kind}/reset` | HR |
| `POST /assessments/ai-criteria/personal/test` `{employee_id, body}` | HR: `{bodies}`; not stored |
| `POST /assessments/ai-criteria/team/test` `{team_id, body}` | HR: `{result}`; not stored |

Settings: `OPENAI_PERSONAL_MODEL` (falls back to `OPENAI_PLAN_MODEL`),
`OPENAI_PERSONAL_TIMEOUT_SECONDS` 90. Readings of phases 3 and 5 use `OPENAI_SURVEY_MODEL`, falling back
to the plan model for the new readings only.

## 5. Team analysis (HR; service `assessment_team_analysis.py`)

`GET /assessments/team-analysis?team_id=&other_team_id=&period=`

```
{period, periods, teams: [{key, name, people}], team: Side, other: Side|null, company: Side,
 checkins: [{key, title, name, scale_min, scale_max, months: [{period, team: {mean,count}, other: {..}|null, company: {..}}]}]}
Side = {key, name, people, too_small,
        mix: [{key, group: personality|interests|aspiration|orientation, name, scale_min, scale_max, mean, count, min, max, low, middle, high}]}
```

`too_small` = fewer than 3 people with a profile: `mix` is empty for that side, and the AI is not called.
`GET/POST /assessments/team-analysis/reading` `{team_id, period, language}`: Reading with
`result: {summary, strengths: [str], gaps: [str], watch: [str]}` or state `too_small`.

## 6. Monthly report (HR)

`GET /assessments/company-insights/report.pdf?period=&language=en|ar` -> PDF
`khaliduo-questionnaires-YYYY-MM.pdf`. Same figures as section 3; no individual named.

## 7. AI features (HR)

`GET /assessments/settings/ai-status` ->
`{features: [{key: plans|survey_reading|report_summary|written_marking|personal_analysis, ready, missing: [setting names], uses_fallback}]}`.
`marking_model()` = `OPENAI_MARKING_MODEL` or `OPENAI_PLAN_MODEL`. Never a key or its part.

## File ownership

| Agent | Backend | Web / tracker |
| --- | --- | --- |
| schedules | `assessment_schedules.py`, `assessment_bulk_assign.py`, `assessment_delivery.py`, `assessment_rules.py`, `assessment_open.py`, `assessment_people.py`, `open_schedule.py`, bank family/care routes, phase 6 PDF, phase 7 | |
| insights-api | `assessment_periods.py`, `assessment_team_placement.py`, `assessment_company_insights.py`, `assessment_period_reading.py`, `assessment_team_analysis.py` | |
| own-results | `questionnaire_results.py`, `assessment_personal_analysis.py`, `assessment_ai_criteria.py`, agent route, notices | tracker |
| web-assign | | schedules, calendar, tests tab, family, care, team placement, quality, AI status, criteria editors |
| web-insights | | company insights, team analysis, portal own results, employee tab |

New web files live in `features/assessments/components/questionnaires/`; translations in
`i18n/questionnaires-<area>-{en,ar}.ts`. Shared registration files (`api/v1/router.py`,
`hci_jobs.py`, `hci_attempts.py`, `core/config.py`, `admin-nav.ts`, `admin-access.ts`, `i18n/admin.ts`,
`i18n/index.ts`): smallest possible edit, re-read before editing.

## Changes

