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
 movers: {rises: [{team_key|"company", key, change, mean, count}], falls: [...]} up to 5 each resting on 3 or more answers, then up to 3 smaller ones}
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

Reading: `{state: none|queued|working|ready|error|not_configured|too_small, language, stale, generated_at, error_code,
result: {summary, changes: [{text}], stands_out: [{text}], watch: [{text}]}|null}`.
The model returns `changes` as `[{about, topic, direction, text}]`. The reply is refused when a direction
does not match the figures or when the text does not name its topic and team (`wrong_direction`,
`unnamed_topic`). A team mix is written without digits. No reading may single out one person,
and an Arabic one may not use the English level words.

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

Details of the payload:

- Every topic also carries `name_ar` ("" when the test has no Arabic topic name). `language` is `en | ar | both`.
- `notices`: only code `history_stopped` = `{code, period, instrument_id, title, title_ar}`: the test is now
  answered in the anonymous staff survey, so the person's own history ends after `period` (the last named month).
  `trends[].stopped_after` is the same month. A test answered by name in one month only has a notice and no trend.
- `statistics.completed_this_month` counts tests, not attempts. `due_this_month` = open now and not submitted.
  `lowest` is null when every topic has the same level.
- `analysis.state` is the state of the newest analysis; `bodies`, `languages`, `generated_at` and `period` are those of
  the last finished one, so an older text stays readable while a new one is `queued`, `working` or in `error`.
  `none` = personal tests are answered but nothing was asked for yet. `changes` is "" in the first analysis.
  The model returns `changes` as `[{test, topic, direction, text}]`; each must match a move the system
  worked out (`moves` in the data block) in topic, direction and wording. It is stored as one text.
- `POST .../analysis`: 409 `ASSESSMENT_AI_NOT_CONFIGURED`, 409 `ASSESSMENT_AI_NO_ANSWERS`.
- Criteria: body 1 to 20000 characters; `versions` (newest first, up to 50) carry `body`; `current` is version 0 when
  nothing was saved. Test routes: the two 409 codes, 409 `TEAM_TOO_SMALL`, 502 `ASSESSMENT_AI_FAILED`.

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
Side = {key, name, people, profiled, too_small,
        mix: [{key, group: personality|interests|aspiration|orientation, name, scale_min, scale_max, mean, count, min, max, low, middle, high}]}
```

`too_small` = fewer than 3 people with a profile: `mix` is empty for that side, and the AI is not called.
`GET/POST /assessments/team-analysis/reading` `{team_id, period, language}`: Reading with
`result: {summary, strengths: [str], gaps: [str], watch: [str]}` or state `too_small`.

## 6. Monthly report (HR)

`GET /assessments/company-insights/report.pdf?period=&language=en|ar` -> PDF
`khaliduo-questionnaires-YYYY-MM.pdf`. Every questionnaire of the month; no individual named.
`GET /assessments/company-insights/report-with-names.pdf` -> the same month with the people,
`...-with-names.pdf`. See "Detailed report (phase 8)".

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

- 30 Dec, own-results: section 4 details added (additive: `name_ar`, notice fields, error codes).
- insights-api, sections 2, 3 and 5:
  - `compare=none` answers without a comparison; absent = the previous calendar month if it has data.
  - Team keys are the team id or `no_team` (name `""`); the company is `company`.
  - Participation rows count questionnaires over the company tests, not people. A copy already
    answered in an earlier month is not counted as asked again.
  - Same-people change of a team: people who were in that team in both months.
  - `actions?period=P` lists findings of P and earlier; `progress.now` is the latest month after the
    finding, up to P.
  - A reading resting on fewer than 3 answers or people has state `too_small` and the AI is not
    called. `result` keeps the last ready text while a newer reading waits or has failed.
  - Every test marked "never sent to the AI" is left out of every reading, also the company one.
  - Team analysis: `profiled` = people with a profile result; topics with fewer than 3 people are left
    out of `mix`; check-in points on fewer than 3 answers have `mean: null` with their count;
    `hidden: ["wellbeing"]` when the viewer lacks the well-being grant. Without `team_id` the first
    team answers. `PUT team-placement/{employee_id}` answers the refreshed listing.
  - A month is made final 15 minutes after it ends.
- 30 Dec, schedules, section 1 (all additive):
  - Refusal codes also include `exam_track` (an exam cannot be in a schedule; assign it on its own) and
    `cannot_deliver` (the engine refused that one test; the others are saved).
  - `POST /schedules` with nothing left to add answers 201 with `schedule: null` and the lists; `bulk-assign`
    answers 422 `ASSESSMENT_BULK_NOTHING` with `details {refused, skipped}`.
  - A leader's refused row for a test another person wrote is `not_yours` with an empty title.
  - `POST /schedules/preview` accepts `schedule_id` (editing: its own rules are not duplicates).
  - Rule rows carry `schedule: {id, name}|null`; with a schedule `can_edit` is false. One rule saved on its own
    that repeats another is 409 `ASSESSMENT_RULE_DUPLICATE` with `details {skipped}`.
  - Errors: 422 `ASSESSMENT_SCHEDULE_INVALID`, 409 `ASSESSMENT_SCHEDULE_ENDED`, 409 `ASSESSMENT_SCHEDULE_STATUS`,
    409 `ASSESSMENT_RULE_CONFIRM` `{count}`, 422 `ASSESSMENT_CARE_REQUIRED` (a recorded detail is replaced, never
    emptied), 422 `ASSESSMENT_FAMILY_INVALID`, 409 `ASSESSMENT_AI_EXCLUDED_LOCKED`.
  - People tab of a test labelled anonymous: `sections` is always empty (who was given it and who answered only).
- 30 Dec, schedules, section 6: `period` may be left out (newest month); 404 `ASSESSMENT_PERIOD_NOT_FOUND` without
  results. An action's owner and description are not printed.

## Review round 2 (December 2026)

- **Titles.** `POST /assessments/assignments/bulk` takes `titles: {instrument_id: str}` (up to 240 characters,
  chosen tests only, blanks ignored). Kept on the rule (`assessment_assignment_rules.title`), used for the
  paper and its reminders. An exam has no custom title (`ASSESSMENT_TITLE_NOT_ALLOWED`).
- **Everyone** includes people hired later on every path. With a due date, people hired up to that day are
  included. With a window (exams at a set time) it means the people of today, and the screen says so
  before saving.
- **Small teams.** "Biggest changes" and the monthly PDF list figures resting on 3 or more answers first,
  then the small ones under a labelled line.
- **Pause.** `QUESTIONNAIRE_MONTHS_ENABLED=false` pauses the worker's snapshots, backfill and freezing only.
- **Migrations** set `lock_timeout = 5s`; all four run in one transaction, so a blocked upgrade changes nothing.
- **After 023**: main is merged here, and `20261230_000110` follows `20270113_000111`.

## Detailed report (phase 8, January 2027)

Services `assessment_report_detail` (figures), `assessment_report_detail_view` (what is printed),
rules `domain/assessments/report_figures.py`. Migration `20261230_000114`.

- **Any set of questionnaires.** A test is in the report when HR gave it a family. No rule looks at a
  code. The number of tests, topics, questions, teams and the scale are read from the data.
- **`hci_instruments.report_settings`** `{direction: higher|lower|neutral, line: 2-9, topics: {name: direction}}`.
  `PATCH .../family` takes it as `report` (left out = unchanged). The test detail and the answer carry
  `report: {direction, line, topics, chosen, topic_names}`; `chosen: false` = the default (profile tests
  neutral, others higher, line 5.5), which the report also says. A copy of a test keeps the settings.
- **Signals.** The score on a 1 to 10 footing where 10 is good, at or under the line = concern, 2 points
  further = strong. Neutral topics never give one. Priority counts tests, not topics: first = 2 strong, or
  1 strong with 3 tests; second = 1 strong or 2 tests; light = 1 test.
- **Report without names.** A team's figure on fewer than 3 answers is not printed. When the hidden answers
  are together fewer than 3, the smallest shown team is hidden too, so nothing can be subtracted. Also left
  out: lowest and highest score, changes resting on a small group now or before, averages without flagged
  answers when fewer than 3 are flagged, how far people of each team got.
- **Report with names** (`require_hr`, audit `assessment_month_names_report_downloaded`): small teams are
  marked, plus who may need attention, people at the line per topic, answers to check, unfinished.
- **Well-being** is printed only when the viewer has the well-being grant; otherwise the report says so.
- **Together/opposite**: Spearman, 10 or more people with both scores, 0.5 or more, 10 pairs at most.
- **AI.** Printing never calls the model. The newest finished reading in the report's language that compares
  with the same month is printed and marked when figures changed since. What the AI receives is unchanged.
