# Review brief: spec 013 "Employee assessments"

You are reviewing a finished feature branch before the owner merges it. Review
only; do not push, merge, deploy, publish an installer, or run anything against
the database in `backend/.env`. Report findings with file and line, most severe
first, and say which checks you ran yourself and whether they passed.

## Where things are
- Branch `feat/013-employee-assessments`, based on `origin/main` (d971180).
  Worktree on this machine: `E:\Kent\khalidouapp-013`. Diff: `git diff d971180...HEAD`.
- Agreed behaviour: `specs/013-employee-assessments/spec.md` and `plan.md`
  (in the owner's checkout `E:\Kent\khalidouapp`, not committed on the branch).
- Endpoint contract as built: `specs/013-employee-assessments/contracts.md`,
  section 7 overrides the earlier sections.
- Repo rules: `AGENTS.md`, `docs/application-architecture.md`,
  `docs/protected-rules.md` (R01-R11 are advisory warnings, not vetoes),
  `docs/hr-only-admin.md`.

## What was built
- One migration for the whole feature: `backend/alembic/versions/20261212_000077_employee_assessments.py`;
  models in `backend/app/models/assessments.py` plus new columns on HCI tables.
- Backend services `backend/app/services/assessment_*.py`, routes
  `backend/app/api/v1/assessments_*.py`, `exam_station.py`,
  `agent_capture_pause.py`, `agent_assessment_notifications.py`; pure rules in
  `backend/app/domain/assessments/` and `domain/hci/projection.py`.
- Web: `frontend/admin-dashboard/src/features/assessments/` (HR and team-leader
  screens, employee "My assessments", exam device at `/exam-station`) and
  routes `src/routes/_app.assessments*.tsx`, `src/routes/exam-station.tsx`.
- Desktop: screenshot pause during the anonymous survey and monthly check-in
  (`frontend/desktop-agent/electron/services/capturePause.ts`), and
  native notifications (`frontend/desktop-agent/electron/services/assessmentNotifications.ts`),
  wired in `electron/main.ts`.
- Everything is behind `ASSESSMENTS_ENABLED` (default off). OpenAI is called
  only from the backend with `OPENAI_API_KEY`; `OPENAI_PLAN_MODEL` defaults to
  empty, which means "not configured".

## Look hardest at these (security and privacy)
1. Exam device identity: device credential issued by pairing, stored hashed;
   station session token separate from portal and admin tokens; can a portal
   or admin token, or a disabled device, reach `/exam-station`?
2. One-use codes: keyed HMAC hash only, bound to employee and exam, 15-minute
   expiry, revocation, 5 wrong codes lock the session (durable counter
   `failed_redemptions`). Race conditions on redeem (row locks, unique indexes).
3. Answer keys: HR and General Admin see all; a leader only on his own draft;
   never in any employee, station or preview response; key reads audited;
   a leader's new draft from a published test does not inherit keys.
4. Anonymous staff survey: `assessment_survey_responses` and
   `assessment_survey_participation` must have no link to each other (no
   identity, no timestamps, response id never returned). Check request
   handling, logs, audit rows and notifications for anything that re-links an
   answer to a person. Known residual risks are listed in the PR.
5. Scope: a team leader sees only his teams (frozen at request time);
   company scoping on every query; HR-only routes refuse leaders.
6. Screenshot pause: only while the employee's own survey or check-in is open,
   at most 120 seconds without renewal, never changes time tracking or idle.
7. Data sent to OpenAI: allow-list only (`plan_rules.check_data`); no question
   text, answers, keys or survey data.

## Behaviour that changed for existing users (confirm it is intended)
- Automatic purge of HCI answers and reports is removed for all HCI campaigns;
  data stays until HR deletes it (explicit, audited delete).
- The 7-person disclosure rule is removed for the staff survey only.
- With the flag on, the employee portal's "My assessments" tab is the new
  screen; HR results also list identified questionnaire, conduct and
  reasoning papers.
- An exam opened with a code but not started within 15 minutes is voided and
  HR reveals a new code.

## Checks to run (all local, isolated)
- `backend/.venv/Scripts/python.exe scripts/check_architecture.py`
- `backend/.venv/Scripts/python.exe scripts/check_protected_rules.py` (advisory)
- Backend: `cd backend; .venv/Scripts/python.exe -m pytest -q tests/test_assessment_*.py`
  (SQLite in memory). For Postgres use only the e2e or a throwaway loopback
  database via `KHALIDUO_TIME_TEST_DATABASE_URL` (host 127.0.0.1, port 55432,
  database name prefix `khaliduo_time_test_`).
- Web: in `frontend/admin-dashboard`: `node node_modules/typescript/bin/tsc --noEmit`,
  `npm run check:architecture`, `node --test src/features/assessments/*.test.ts`.
- Desktop: in `frontend/desktop-agent`: `npm test`, `npm run lint`.
- Browser journeys (isolated stack): `cd e2e; node lib/up.ts`, then
  `$env:E2E_REUSE_STACK=1; npx playwright test --project=web web/assessments.spec.ts web/hci-delivery.spec.ts`,
  then `node lib/down.ts`. The exam journey needs a fresh stack.
- Full gate: `scripts/test-khaliduo.ps1 -Suite all -Profile quick`; the report
  lands in `test-reports/<run>/summary.json`.

## Known gaps (do not report as new findings unless you disagree)
- Tested on Python 3.14; CI uses 3.12.
- Survey windows, scheduled notifications and queued plans need the existing
  supervised worker `python -m app.jobs.hci` running in production.
- Open owner decisions: survey notice wording; whether questionnaire results
  feed the plan (default no); which OpenAI model; labelling existing
  specialist papers as level 1.

## What to return
A verdict (ready / changes needed), findings with file:line and a concrete
failure scenario, which checks you ran with their summary lines, and anything
you could not verify.
