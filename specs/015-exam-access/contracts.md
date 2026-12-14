# Spec 015 contracts

Lead-owned: the migration `20261215_000087_exam_access.py`, the models, this
file and `spec.md`. **No agent creates or edits an Alembic migration or a
model.** If you need a schema change, stop and report it.

Envelope, errors, auth and paging follow the existing API (`success_response`,
`ApiError(code, message, status)`). The API keeps the `/api/v1/exam-station`
prefix; only the web route changes to `/exam`.

## Schema (already in the branch)

- `assessment_exam_station_sessions`: `device_id` nullable (never written
  now), new `person` ("employee" | "candidate"), new `exam_code_id` (FK to
  `assessment_exam_codes`, the employee code that opened the list).
- `assessment_exam_codes`: `request_id`, `instrument_id` nullable (null on
  spec 015 codes). New `assessment_exam_code_requests(code_id, request_id)`:
  the exams one code covers.
- `assessment_exam_sign_in_failures(company_id, account_key, failed_at)`:
  `account_key` = HMAC-SHA256 hex of the lower-cased, trimmed email, keyed
  with the same server secret family the exam-code HMAC uses.
- `hci_assignments.exam_leave_count`, `exam_leave_seconds` (int, default 0).

## Exam API (public, `/api/v1/exam-station`)

Exam session token: `Authorization: Bearer kxs_…` (unchanged format). No
`X-Exam-Device` header anywhere; requests that still send it are fine (it is
ignored).

| Method, path | Body | Answer |
| --- | --- | --- |
| POST `/sign-in` | `{email, password}` | `SignIn` |
| POST `/sign-in/portal` | none; `Authorization: Bearer <employee portal token>` | `SignIn` (person always "employee") |
| POST `/sign-out` | none | 204 |
| POST `/redeem` | `{code}` | `ExamList` (employee only) |
| GET `/exams` | none | `ExamList` |
| POST `/exams/{request_id}/open` | none | `Intro` (as today) |
| GET `/attempt/intro`, POST `/attempt/start`, GET `/attempt` | as today | as today |
| PUT `/attempt/answers` | as today + optional `leave: {count, seconds}` | as today |
| POST `/attempt/submit` | as today + optional `leave: {count, seconds}` | as today |
| GET `/attempt/figures/{asset_id}` | as today | as today |

Removed: `/pair`, `/device`, `/candidate/unlock`, `/candidate/exams`,
`/candidate/exams/{id}/open`.

```ts
type SignIn = {
  session_token: string;
  person: "employee" | "candidate";
  name: string;
  expires_at: string;
  attempt_id: string | null;   // a running attempt carried over
  list_open: boolean;          // employee: code already redeemed in a carried-over list; candidate: always true
};
type ExamList = {
  name: string;
  person: "employee" | "candidate";
  notice: CandidateNotice | null;   // candidate only, the spec 014 notice
  exams: {
    request_id: string; title: string; title_ar: string; subject: string | null;
    level: number | null; time_limit_minutes: number; item_count: number;
    languages: ("en" | "ar")[]; state: "available" | "in_progress" | "taken";
  }[];
  all_done: boolean;   // every exam taken: the page shows the finish screen and signs out
};
```

Errors (code, status, message):
- `UNAUTHORIZED` 401 "Email or password is incorrect." (unknown email, wrong
  password, refused candidate, candidate with nothing left to take).
- `EXAM_SIGN_IN_LOCKED` 429 "Too many attempts. Try again in 15 minutes."
- `EXAM_SESSION_ENDED` 401 "This exam session has ended. Sign in again."
- `EXAM_CODE_REQUIRED` 409 "Enter the code HR gave you." (employee, GET
  `/exams` or open before a code).
- `EXAM_CODE_INVALID` 422, `EXAM_CODE_LOCKED` 429 (unchanged).
- `EXAM_ATTEMPT_EXPIRED` 409 (unchanged) — the route also starts AI marking.
- `EXAM_NOT_ON_LIST` 404 "This exam is not on your list."

`leave` values are running totals for the attempt; the server stores
`max(old, new)`, caps count at 10 000 and seconds at the attempt length + 1
hour, and ignores them when the attempt is not in progress.

## Admin API (`/api/v1/assessments`)

| Method, path | Who | Body / query | Answer |
| --- | --- | --- | --- |
| GET `/exam-codes/ready` | `assessments.codes.reveal` | `page, page_size, search` | page of `{employee_id, name, team: string \| null, exams: {request_id, title}[], active_code_expires_at: string \| null}` (employees only, never candidates) |
| POST `/employees/{employee_id}/exam-code` | same | none | `{code, expires_at, exams: {request_id, title}[]}`; 409 `EXAM_NOTHING_READY` "No exam is ready for this person." |
| GET `/exam-sessions` | same | `page, page_size` | page of `{session_id, employee_id, name, person, exams_left, started_at, expires_at, running: {title, deadline} \| null}` (active sessions only) |
| POST `/exam-sessions/{session_id}/close` | same | none | `{closed: true}`; audit `exam_session_closed` |
| POST `/candidates/{candidate_id}/password` | HR (as today) | as today | as today; now also ends the candidate's open exam sessions; audit `candidate_password_reset` |
| GET `/attempts/{id}/answers` | as today | | adds `left_page: {count, seconds} \| null` — set for HR only, null for anyone else |
| POST `/rules/bulk-assign/preview` | HR, team leader | `BulkAssign` | `{reach: number, people: {employee_id, name, team}[] (first 50), refused: {instrument_id, reason}[]}` |
| POST `/rules/bulk-assign` | HR, team leader | `BulkAssign & {confirmed_reach: number}` | `{rules: {rule_id, instrument_id, reach}[]}`; 409 `ASSESSMENT_REACH_CHANGED` when `confirmed_reach` differs |

Removed: `/exam-devices*`, POST `/exam-requests/{id}/code`,
POST `/candidates/{id}/code`.

```ts
type BulkAssign = {
  instrument_ids: string[];          // 1..20 tests
  employee_ids?: string[];           // 1..500 people, or
  team_id?: string;                  // one team (exactly one of the two)
  due_at?: string | null;
};
```

## Ownership (agents)

- **A, backend exam access**: `api/v1/exam_station.py`,
  `services/assessment_station.py`, `services/assessment_devices.py`
  (remove), the code/session parts of `services/assessment_exams.py`,
  candidate code/password parts of `services/assessment_candidates.py`,
  `domain/assessments/exam_codes.py`, `candidate_rules.py`, station schemas,
  the routes for codes/sessions/devices/candidate code in
  `api/v1/assessments_exam.py` and `assessments_candidates.py`,
  `left_page` in `services/assessment_results.py`, and their backend tests.
- **B, bulk assignment (backend + web)**: `services/assessment_rules.py` (or
  a new `assessment_bulk_assign.py`), its routes in
  `api/v1/assessments_rules.py`, `AssignTestsDialog.tsx`,
  `AssignTestsBar.tsx`, `TeamTestsPanel.tsx`, `PersonRulesCard.tsx`, the
  assignment API/query/model files, and their tests.
- **C, exam page (web)**: `components/station/*`, station api/queries/model
  and i18n files, `routes/exam.tsx` (new) and `routes/exam-station.tsx`
  (redirect), station web tests.
- **D, admin screens, docs and e2e**: remove `DevicesPage.tsx` and its
  route/nav, `SessionsPage.tsx` → Codes & sessions, candidate pages (no
  code, Reset password), the `left_page` line on `AnswerSheetPage.tsx`, HR
  wording that mentions devices or the candidate code, admin api/query/model
  types for these, `docs/` candidate journey and protected-rules Arabic
  notes, `e2e/web/assessments.spec.ts` and `candidates.spec.ts`.
Shared files (`model/contracts.ts`, `model/admin-types.ts`,
`schemas/assessments.py`): add only what your part needs, in its own block.
