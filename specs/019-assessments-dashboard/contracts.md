# Spec 019: Assessments dashboard — contracts (wave 0)

Branch `feat/019-assessments-dashboard`, built on `feat/018-results-export` (dff4bef).
No migration in A/B (Alembic head stays `20261216_000089`). Read-only endpoints only.
No change to marking, permissions, exam flow or stored data.

## 1. Navigation (part A)

Five groups. Each existing page keeps its path, so every old URL keeps working.

| Group | Second-level items (path) |
|---|---|
| Overview | `/assessments` |
| Exams | Requests `/assessments/requests`, Codes & sessions `/assessments/sessions`, Assignments `/assessments/assignments`, Schedule `/assessments/schedule` |
| Tests | Test bank `/assessments/bank`, Import `/assessments/import`, Access & tests by team `/assessments/settings` |
| Results | All results `/assessments/results`, Team grid `/assessments/results/grid` (new route), Marking `/assessments/marking`, Development plans `/assessments/plans`, Survey insights `/assessments/insights` |
| Candidates | `/assessments/candidates` |

- Group URLs `/assessments/exams` and `/assessments/tests` redirect to the group's first
  item the admin may see.
- Old `/assessments/results?view=grid` (or `?tab=grid`) redirects to `/assessments/results/grid`.
- Item visibility = today's `sectionVisible` (unchanged). A group shows when one of its items does;
  the second-level row hides when the group has a single visible item.
- Badges: Exams group + Requests item = requests waiting for this admin
  (`useRequestCount(stage)`); Results group + Marking item = `useMarkingCount`. Zero shows no badge.

## 2. Statistics endpoint (part B)

`GET /api/v1/assessments/admin/overview/stats`

Query: `date_from`, `date_to` (YYYY-MM-DD, company time zone, inclusive; default last 30 days
ending today), `team_id` (UUID, optional), `person_type` (`employee` | `candidate`, optional).

Access: HR, General Admin, team leaders (`access.require_leader_or_hr()`).
- Leader: attempts in `leader_request_scope(access)` only; never candidates
  (`person_type=candidate` → 403 `ASSESSMENT_FORBIDDEN`); `team_id` must be one of his teams.
- HR: company-wide. Team rule as export: employee → request's frozen team; candidate → applied team.

Counting rules ("taken" attempt): `track='exam'`, `status='submitted'`, `reset_at IS NULL`,
`result_released_at IS NOT NULL`, `submitted_at` inside the period. Candidates past retention
excluded. Scores from `hci_assignments.score_total` / `passed` (never decrypt). Voided/reset never count.

Response `data`:
```json
{
  "period": {"date_from": "2026-11-16", "date_to": "2026-12-15",
             "previous_from": "2026-10-17", "previous_to": "2026-11-15"},
  "scope": "company | teams",
  "min_team_results": 3,
  "tiles": {
    "exams_taken":     {"value": 42,   "previous": 30},
    "pass_rate":       {"value": 61.9, "previous": 50.0},
    "average_score":   {"value": 6.8,  "previous": 6.1},
    "waiting_marking": {"value": 4},
    "candidates_in_progress": {"value": 2}
  },
  "needs_action": {"requests": 3, "codes_ready": 5, "to_mark": 4, "held_results": 1},
  "by_test": [{"instrument_id": "...", "code": "LOG-ADV", "title": "...", "taken": 12,
               "average_score": 6.4, "pass_rate": 58.3, "pass_mark": 6.0}],
  "distribution": [{"from": 0, "to": 1, "count": 0}, "... 10 buckets, last is 9 to 10 inclusive"],
  "by_team": [{"team_id": "...", "name": "AI", "taken": 7, "pass_rate": 71.4, "enough_data": true},
              {"team_id": "...", "name": "QA", "taken": 2, "pass_rate": null, "enough_data": false}],
  "weekly": [{"week_start": "2026-11-16", "taken": 5}],
  "recent": [{"attempt_id": "...", "person_id": "...", "name": "...", "person_type": "employee",
              "code": "LOG-ADV", "title": "...", "score": 7.5, "passed": true,
              "released_at": "2026-12-14T10:00:00Z"}],
  "generated_at": "2026-12-15T09:00:00Z"
}
```
- Rates are percentages 0–100 with one decimal, `null` when nothing was taken (never a fake 0).
- `previous` covers the same number of days immediately before `date_from`.
- `waiting_marking`: submitted, not released, not held (point in time, filters for team/type apply).
- `candidates_in_progress`: HR only (`null` for leaders): candidate accounts not deleted, not
  past retention, no outcome, with at least one exam not yet submitted.
- `needs_action`: point in time; a key is `null` when this admin cannot act on it
  (requests: has a request stage; codes_ready: `assessments.codes.reveal`; to_mark: canSeeMarking;
  held_results: HR). Same numbers as the existing list endpoints.
- `by_team`: `enough_data=false` and `pass_rate=null` when `taken < min_team_results` (3; no
  minimum existed before, this is the new constant `MIN_TEAM_RESULTS`).
- `by_test` ordered by taken desc, at most 20. `weekly` covers every ISO week (Monday start)
  touching the period, zeros included. `recent`: last 10 released in scope, newest first.
- Cache: 60 s in-process, key = (company, HR or sorted leader team ids, filters). Bounded size.
- Query budget: fixed number of SQL statements (no per-row queries), test asserts it.

## 3. Overview URL state

Route `/assessments` search params: `from`, `to` (YYYY-MM-DD), `team` (UUID), `type`
(`employee` | `candidate`). Invalid values drop to defaults.
Tiles link to `/assessments/results` with `from`, `to`, `team`, `type` and, for pass rate,
`outcome=pass` (Results reads these in part C). Waiting-for-marking links to `/assessments/marking`;
candidates in progress to `/assessments/candidates`.

## 4. Language

The admin app has no Arabic mode. 019 adds an English/Arabic switch for the Assessments
navigation, Overview, Results and Candidates list (`features/assessments/i18n/admin-en.ts`,
`admin-ar.ts`, choice kept in localStorage `khaliduo.assessments.adminLanguage`). Arabic sets
`dir="rtl"` and `lang="ar"` on the assessments area; numbers stay Latin digits. Pages not yet
translated stay English and left-to-right.
