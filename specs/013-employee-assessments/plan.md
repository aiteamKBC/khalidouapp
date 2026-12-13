# 013 — Employee assessments: implementation plan

Read `spec.md` first. This file says how to build it, in what order, and how the
work is split across parallel agents.

## 0. Non-negotiable guardrails
1. Read `AGENTS.md`, `docs/application-architecture.md`, `docs/protected-rules.md`
   and `docs/hr-only-admin.md` before changing anything.
2. Work on a feature branch from the latest `origin/main`, in a separate git
   worktree (`git worktree add`). The owner's main checkout has line-ending
   noise on about 213 files and one real uncommitted change in
   `frontend/scripts/build-desktop-installer.ps1`; leave that checkout alone.
3. Never force-push or rewrite history (main syncs with Lovable). Do not push to
   `main`. Open a pull request; do not merge it yourself.
4. Do not deploy, do not publish a desktop installer, do not trigger the
   production workflow.
5. `backend/.env` may point at the live database. Never start the backend,
   run Alembic, seed or import against it. Use the isolated environment:
   `py -3.12 scripts/local_dev.py setup` then `api` / `web`, or the e2e stack.
6. Never print, commit or copy secrets, employee data, screenshots, answer keys
   or SharePoint source files. `OPENAI_API_KEY` is backend-only; never a
   `VITE_*` variable; never logged.
7. Sensitive areas follow the repo's warn-and-continue rule: state the affected
   behaviour and risk in Arabic, then proceed and test. Expect R08 (permissions
   and facts), R09 (privacy / capture) and R05 (identity and session).
8. A failed, skipped or unrun check is never reported as passed.

## 1. What already exists (reuse, do not rebuild)
- Tables: `hci_instruments`, `hci_content_versions`, `hci_assessor_materials`
  (encrypted keys), `hci_content_assets`, `hci_campaigns`, `hci_assignments`
  (encrypted form, answers, result), `hci_departments` (1:1 with a team),
  `hci_access_policies`, `hci_development_actions`, `hci_scoring_definitions`.
- Services under `backend/app/services/hci_*.py`, pure rules under
  `backend/app/domain/hci/`, routes under `backend/app/api/v1/hci_*.py`.
- Attempt engine: `me/assignments` start, autosave answers, submit, withdraw,
  figures; timer and resume.
- Scoring for `single_choice`, `numeric_entry`, `scale`; `free_text` exists.
- Planning, recurrence and jobs for the 10th / 20th windows and reminders.
- Word compiler and importer: `scripts/operations/compile_hci_sources.py`,
  `scripts/operations/import_hci_drafts.py`.
- Web components in `frontend/admin-dashboard/src/features/hci/` (DraftEditor,
  AnswerKeyEditor, ParticipantAssessments, ContentLibrary and others).
- Tracker capture privacy hook: `frontend/desktop-agent/electron/services/screenshotPrivacy.ts`.
- Existing idle-explanation requests; existing task notifications and email.

## 2. What must change
- Assessment admin routes currently redirect to HR: add an "Assessments"
  section inside the HR navigation instead of reviving the old workspace shell.
- Authoring rights: team leaders by default; edit limited to author and HR.
- Answer-key access: HR and General Admin; a leader only while his own test is
  a draft. Enforce on the server.
- Targeting: team-based mapping managed by HR, replacing specialization /
  stack / seniority eligibility for this feature.
- Result release: automatic for fully auto-scored attempts.
- Monthly survey: today the code refuses anonymous collection. Build a real
  anonymous path and remove the 7-person disclosure rule for this survey.
- `domain/hci/privacy.py` notice text no longer matches; rewrite it.
- Retention: no automatic purge for this feature.
- Workflow simplification: draft -> preview -> publish -> retire.

## 3. What is new
Subjects, levels, pass mark, track; exam catalogue and requests; two-step
approval; one-use code; exam devices; exam screen; attempt reset; anonymous
response store and participation flag; screenshot pause signal; tables in
questions; import screens (Excel/CSV, Word, copy); AI development plan;
tooling to load the 31 papers not yet in the database.

## 4. Architecture rules for this feature
- Backend: routes authenticate, validate and delegate; services own use cases
  and scoped SQL; pure rules in `domain/`. One Alembic head.
- New pure domain modules (suggested): `domain/assessments/levels.py`
  (prerequisite and pass logic), `exam_codes.py` (generation, expiry, binding),
  `survey_anonymity.py` (what may be stored together).
- Exam device identity: issue a device credential at registration, stored
  hashed, required on every exam-station request in addition to the employee
  session and the code. Model it on the existing tracker device token.
- Exam-station API surface is separate from the admin and employee-portal
  surfaces and exposes only: sign-in, redeem code, attempt detail, save
  answers, submit.
- Anonymous survey: answers table has no employee, device, IP or session
  reference and only a coarse period; participation flag lives in a different
  table with no response id. Do not write both in a way that lets ordering or
  timestamps join them. Keep request logging free of answer payloads.
- Web: feature folders with api / queries / model / components; TanStack Query
  as the only server cache; pending and error states, never fake zeroes.
- Desktop: put the screenshot-pause logic in a small pure module under
  `electron/services` with `node --test` coverage; do not grow `main.ts`.
- All new UI text in English with Arabic where the content is bilingual;
  right-to-left layout for Arabic question text.

## 5. Build waves and agent split

Run a minimum of 3 and a maximum of 5 agents in parallel, each in its own git
worktree and branch, coordinated by one lead session. The lead owns the
integration branch, merges agent branches, resolves conflicts and runs the
full checks.

### Wave 0 — foundation (lead alone, sequential, before any parallel work)
1. Create the integration branch and worktree.
2. Write ALL database migrations for the whole feature up front, so parallel
   agents never create competing Alembic heads: subject/level/pass mark/track
   on instruments; team-to-paper mapping; exam requests and approvals; exam
   codes; exam devices; attempt reset log; anonymous survey responses and
   participation flags; development criteria (versioned) and plans; removal of
   the purge requirement.
3. Add the SQLAlchemy models and empty service/route modules with agreed
   function signatures and Pydantic schemas (the contract).
4. Add the permission keys and defaults, and the "Assessments" navigation
   entry behind a feature flag.
5. Commit a short `contracts.md` in this folder listing endpoints, payloads and
   shared TypeScript types. Agents build against it and change it only through
   the lead.

### Wave 1 — parallel agents
| Agent | Scope | Main paths |
| --- | --- | --- |
| A. Exam backend | Catalogue, eligibility by team and level, requests, two-step approval, code, exam devices, exam-station API, auto release, level unlock, attempt reset, team results queries | `backend/app/services`, `backend/app/api/v1`, `backend/app/domain`, `backend/tests` |
| B. Open track backend + tracker | Open assignments to all staff, monthly windows, anonymous store and participation flag, survey reporting without a minimum, notifications, retention change; screenshot pause in the desktop agent | `backend/app/services/hci_*`, `backend/tests`, `frontend/desktop-agent` |
| C. Employee and exam-device UI | E1-E8 and X1-X6. Must load and follow the frontend-design skill | `frontend/admin-dashboard/src/features`, `routes/employee*`, new exam-station route |
| D. HR and team-leader UI | L1-L6 and H1-H11, editor, preview, import screens. Must load and follow the frontend-design skill | `frontend/admin-dashboard/src/features`, `routes/_app.*` |
| E. Content, import and AI plan | Tables in questions; Excel/CSV and Word import services with problem lists; copy; loader for the 51 papers (dry-run by default, local only); OpenAI plan service with the prompts, criteria versions, leader edit | `backend/app/services`, `scripts/operations`, `backend/tests` |

If only three agents are run, merge A+E and B stays alone, C+D merge.

### Wave 2 — integration (lead)
Merge, then end-to-end journeys in the isolated stack: request -> approvals ->
code -> exam device -> auto result -> next level unlock; open questionnaire;
survey with screenshot pause; leader writes and publishes a test; import a
spreadsheet; generate and edit a plan. Rewrite or retire the HCI tests and
release contracts that assumed the old flows, and say which ones.

## 6. Verification
- `backend/.venv/Scripts/python.exe scripts/check_architecture.py`
- `py -3.12 scripts/check_protected_rules.py` (advisory; report its warnings)
- Backend `pytest`, including new tests for: prerequisite levels; code single
  use, expiry and binding; wrong device refused; author cannot be assigned own
  test; leader cannot read published keys or other teams' results; anonymous
  rows carry no identity; no minimum on survey results.
- Desktop `npm test`, lint and build for the screenshot-pause change.
- Web type check, lint, architecture check and Playwright journeys.
- Use `scripts/test-khaliduo.ps1 -Suite all -Profile quick` before asking for
  review, and attach the report path.

## 7. Open points to raise with the owner, not to decide silently
- Exact survey notice wording.
- Whether questionnaire results may feed the plan when an employee opts in
  (default: not used).
- Which OpenAI model to call (make it a setting).
- Whether to label each existing specialist paper as level 1.
