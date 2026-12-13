# 014 — Contracts (Wave 0)

Lead-owned. Agents change behaviour only through this file; schema changes
come back to the lead. Agreed behaviour: `spec.md` (owner's checkout,
`E:\Kent\khalidouapp\specs\014-candidate-assessments\spec.md`). Guardrails and
architecture rules of spec 013 (`plan.md`) apply unchanged.

Base branch: `feat/014-candidate-assessments` from `feat/013-employee-assessments`
(2ef3925). 013 is not merged into `main` yet.

## 0. Ownership

| Area | Owner | Files |
| --- | --- | --- |
| Migration, models, settings, pure rules, secrets, flag guard, shared TS types | lead (done) | `alembic/versions/20261213_000078_candidate_assessments.py`, `models/assessments.py` (Candidate, CandidateCode, station `candidate_code_id`), `core/config.py`, `domain/assessments/candidates.py`, `core/assessment_secrets.py`, `services/assessment_access.py` (`candidates_enabled`, `require_candidates_enabled`), `features/assessments/model/candidates.ts` |
| Section 6 audit outside the assessment services | lead | every non-`assessment_*` backend file |
| Backend: candidates, password, code, station candidate flow, outcome, deletion, exclusions inside `assessment_*` services | agent A | new `services/assessment_candidates.py`, new `api/v1/assessments_candidates.py`, `services/assessment_station.py`, `api/v1/exam_station.py`, other `services/assessment_*.py`, `jobs`/`hci_jobs.py` hook, tests `tests/test_candidate_*.py` |
| HR and team-leader screens | agent B | new `features/assessments/components/candidates/*`, `features/assessments/api/admin-candidates.ts`, `features/assessments/queries/candidates.ts`, small hooks in `routes/_app.people.tsx` and the assessments section |
| Exam device: candidate exam list and notice | agent C | `features/assessments/components/station/*` (new `StationCandidateList.tsx`, `StationCandidateNotice.tsx`), `api/station.ts`, `model/station*.ts`, tests `station*.test.ts` |

No agent creates an Alembic migration.

## 1. Data (lead, done)

- A candidate is an `employees` row with `status = "candidate"`,
  `employee_code = "CAND-0001"…` (`candidates.employee_code`,
  `candidates.next_sequence`), `portal_password_hash = NULL` always,
  `primary_team_id = NULL` until hired, no `team_members` row until hired.
- `assessment_candidates` (one per candidate): phone, position,
  applied_team_id (reference only), interview_date, temp_password_hash
  (bcrypt), password_issued_at, account_expires_at, outcome
  (`hired|not_hired|null`), outcome_at, outcome_by_admin_user_id,
  delete_after, created_by_admin_user_id, revision.
- `assessment_candidate_codes`: HMAC `code_hash` only
  (`candidate_code_hash`, domain-separated from exam codes), revealed_by,
  revealed_at, expires_at (8 h, `CANDIDATE_CODE_HOURS`), revoked_at.
- `assessment_exam_station_sessions.candidate_code_id`: set when a candidate
  enters a valid code; the exam list is open only while that code is valid.
- Settings: `CANDIDATES_ENABLED` (false), `CANDIDATE_ACCOUNT_DAYS` (14),
  `CANDIDATE_CODE_HOURS` (8), `CANDIDATE_RETENTION_MONTHS` (6). The switch is
  effective only while `ASSESSMENTS_ENABLED` is on.

## 2. Rules every agent relies on

1. **A candidate never receives a result.** No response from `/exam-station/*`
   (or any route a candidate token can reach) contains `score_total`,
   `passed`, section scores, a pass mark, a result, feedback or answer keys.
   Submit answers `{"status": "submitted"}`. Agent A adds a test that walks
   every station response body for a candidate and fails on any such key.
2. Candidate results are visible only to HR / General Admin and to the leader
   of the candidate's applied team. Exam requests for a candidate carry
   `team_id = applied_team_id` so the spec 013 leader scope works, but
   candidates are excluded from the spec 013 employee lists (H1/L1 requests,
   H2 codes and sessions, H9/L2 results grid, marking queue keeps them so HR
   can mark — the marker sees no candidate details beyond the name).
3. Candidate exam requests: `origin = "hr_assign"`, `status = "approved"`, no
   leader step, no level prerequisite, `request_key` from the create call.
   Removing an exam: only while it has no attempt except voided ones; the
   request becomes `cancelled`.
4. One attempt per assignment. "Taken" = an attempt with status `submitted`
   (or later marking states). A voided attempt (15-minute rule) returns the
   exam to the list while the candidate code is valid.
5. Secrets: the temporary password and the candidate code are returned once
   in the HTTP response and never logged, emailed, audited or stored in plain
   text. Audit entries record the action, actor and candidate id only.
6. No email, in-app, desktop or portal notification is ever created for a
   candidate. Hiring sends the normal employee invitation email, because he is
   then an employee.
7. A candidate never appears in a staff query (spec section 6). The lead
   audits all non-assessment services; agent A covers every `assessment_*`
   service and lists what it changed.

## 3. Admin API (agent A), prefix `/api/v1/assessments/candidates`

All routes: `require_assessments_enabled`, `require_candidates_enabled`,
`no-store`, company scope. Envelope `success_response`; errors `ApiError`.
Stale writes: 409 `HCI_REVISION_CONFLICT` with `expected_revision`.

| Method and path | Who | Body / query | Response |
| --- | --- | --- | --- |
| `GET /` | HR; leader (applied team in his teams) | `status=open\|hired\|not_hired\|all` (default open), `search`, `page`, `page_size<=100` | `CandidateRow[]` + `meta` |
| `GET /exam-options` | HR | `search` | `CandidateExamOption[]`: published exam-track tests, any team |
| `POST /` | HR | `CandidateCreate` | 201 `CandidateCreated` (password once) |
| `GET /{id}` | HR; leader of applied team | | `CandidateDetail` (HR-only fields omitted for leaders) |
| `PATCH /{id}` | HR | name, email, phone, position, applied_team_id, interview_date, expected_revision | `CandidateDetail` |
| `POST /{id}/exams` | HR | `instrument_ids`, `expected_revision`, `request_key` | `CandidateDetail` |
| `DELETE /{id}/exams/{request_id}` | HR | `expected_revision` (query) | `CandidateDetail`; 409 `CANDIDATE_EXAM_STARTED` |
| `POST /{id}/password` | HR | `expected_revision` | `CandidateSecret` (replaces the old one) |
| `POST /{id}/code` | HR | | `CandidateCodeReveal` (revokes the previous code); 409 `CANDIDATE_NO_OPEN_EXAMS`, `CANDIDATE_SIGN_IN_CLOSED` |
| `POST /{id}/extend` | HR | `days` (1..90), `expected_revision` | `CandidateDetail` |
| `POST /{id}/outcome` | HR | `outcome`, `expected_revision` | hired: `{employee_id, invitation_sent}`; not hired: `CandidateDetail` |
| `DELETE /{id}` | HR | `confirm` = candidate's name | 204 |

Errors: `CANDIDATE_EMAIL_TAKEN` (409; employee or another candidate; message
says when a past candidate's record blocks it and until when),
`CANDIDATE_NOT_FOUND` (404, also for a leader outside scope),
`CANDIDATE_DECIDED` (409 after an outcome), `ASSESSMENTS_FORBIDDEN` (403).

Audit actions (`record_audit_log`, entity `assessment_candidate`, no secret,
no answers): `candidate.created`, `candidate.updated`, `candidate.exams_added`,
`candidate.exam_removed`, `candidate.password_issued`, `candidate.code_revealed`,
`candidate.extended`, `candidate.hired`, `candidate.not_hired`,
`candidate.deleted` (HR) and `candidate.deleted_automatically` (job; admin id
null, details `{reason: "retention"}`).

Hired: status `invited`, `primary_team_id = applied_team_id`, a
`team_members` row for that team, `temp_password_hash = NULL`, every candidate
code revoked, open station sessions ended, the normal invitation issued and
emailed (existing People flow), `delete_after = NULL`, results stay.
Not hired: `outcome_at = now`, sessions ended, codes revoked,
`delete_after = add_months(now, 6)`.
No outcome: `delete_after = add_months(account_expires_at, 6)`, recomputed on
extend.

Deletion (job and HR): one transaction removes the candidate's station
sessions, codes, attempt resets, attempts (`hci_assignments`), exam requests,
assessment candidate row, plan rows if any, then the employee row. Runs in
`hci_jobs` maintenance (bounded, `limit`), never for `outcome = hired`.

## 4. Exam device API (agent A), prefix `/api/v1/exam-station`

- `POST /sign-in`: unchanged body. Also accepts a candidate whose
  `sign_in_refusal` is None (password checked against `temp_password_hash`).
  Response adds `person: "employee" | "candidate"`. Wrong or refused
  candidate sign-in answers exactly like a wrong password (401 `UNAUTHORIZED`).
- `POST /candidate/unlock` `{code}`: candidate sessions only (employees get
  403 `EXAM_STATION_CANDIDATE_ONLY`). Wrong code counts toward the same
  5-per-session limit (`EXAM_CODE_LOCKED`). Sets `candidate_code_id`.
  Returns `CandidateExamList`.
- `GET /candidate/exams`: `CandidateExamList` while the code is valid;
  otherwise 403 `CANDIDATE_CODE_REQUIRED` (client returns to the code screen).
- `POST /candidate/exams/{request_id}/open`: opens the attempt (same packet,
  pass mark frozen, as spec 013 redeem) and binds it to the session. Returns
  `StationIntro`. 409 `EXAM_ATTEMPT_ACTIVE` if another attempt is open,
  `CANDIDATE_EXAM_TAKEN` if already taken.
- `/attempt/intro`, `/attempt/start`, `/attempt`, `/attempt/answers`,
  `/attempt/submit`, figures: unchanged. After a candidate submits, the
  session's `attempt_id` is cleared so the list is reachable again.
- The redeem route (`POST /redeem`, employee codes) refuses candidate sessions
  with 403 `EXAM_STATION_EMPLOYEE_ONLY`.

## 5. Screens

Agent B (People page and assessments section, HR and leader): "Add candidate"
button, Candidates tab, add dialog ending on the one-time password panel,
candidate detail with actions, leader read-only list and results. Agent C
(exam device): after X1 sign-in a candidate goes to "Enter your candidate
code", then the notice (before his first exam), then the exam list; each card
opens X3; after X6 "Thank you, your answers were submitted" he returns to the
list. Both load the frontend-design skill and match the spec 013 screens.

## 6. As built (integration)

Differences from sections 3 and 4, as merged:
- Extra errors: `CANDIDATE_TEAM_INVALID` (422), `CANDIDATE_CONFIRM_MISMATCH`
  (422), `CANDIDATE_USE_CANDIDATE_CODE` (409, spec 013 per-exam reveal on a
  candidate request), `ASSESSMENT_REQUEST_OPEN` (409), chosen exams must be
  published and timed (`ASSESSMENT_EXAM_UNAVAILABLE`,
  `ASSESSMENT_TIME_LIMIT_REQUIRED`). Wrong candidate code: `EXAM_CODE_INVALID`
  (422); fifth: `EXAM_CODE_LOCKED` (429).
- Creation also refuses an email used by an admin user in the company.
- `/assessments/access` reports `candidates_enabled` and `candidate_account_days`.
- `POST /{id}/code` does not raise the revision. Delete reads `confirm` from
  the query. Exam options: `search`, at most 200.
- Hired and not hired both clear the temporary password; hiring creates the
  default work profile and sends the normal invitation; untaken exams stay.
- Extend adds days to the later of the current expiry and now.
- Changing the applied team moves `team_id` on all his exam requests.
- Audit `entity_name` is the CAND code, never the name or email.
- A candidate's session ends when his account expires or an outcome is set,
  even mid-exam; saved answers are submitted at the deadline.
- Scheduled deletion: `hci_jobs.maintain` -> `delete_due`, 20 per run, also
  while the switch is off; it also removes his HCI notifications, response
  assets, development actions, plan settings and task notifications.
