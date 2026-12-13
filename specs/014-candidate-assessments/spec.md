# 014 — Candidate assessments (interview testing)

Status: agreed with the owner on 13 December 2026. A temporary, lightweight way
to test job candidates with the exam bank and exam devices from spec 013. Full
recruitment (vacancies, applications, interviews) stays out of scope.

Depends on spec 013 (`feat/013-employee-assessments`). Build on top of that
branch, or on `main` once 013 is merged.

## 1. What a candidate is
- A candidate is a person record of the same kind as an employee, so exam
  attempts and results work unchanged, but with its own status `candidate`.
- A candidate is NOT staff. By default he must be excluded everywhere an
  employee appears. He is included only where this spec says so.
- Candidates exist only when `CANDIDATES_ENABLED` is on (default off; requires
  `ASSESSMENTS_ENABLED`).

## 2. Adding a candidate (HR only)
People page -> "Add candidate" button -> form:

| Field | Required | Notes |
| --- | --- | --- |
| Full name | yes | |
| Email | yes | Must not already belong to an employee or another open candidate |
| Phone | no | |
| Position applied for | yes | Free text |
| Team applied to | no | Reference only; the candidate is not made a team member |
| Interview date | no | |
| Exams | no | Multi-select from ANY published exam-track test in the bank |

No CV upload in this version.

On save:
1. The candidate is created with status `candidate` and a generated code such
   as `CAND-0001` for the employee code.
2. Each selected exam is assigned to him directly as an approved exam request
   (origin `hr_assign`). No request step, no team-leader step, no level
   prerequisite. HR can add or remove unstarted exams later.
3. A temporary password is generated on the server and shown to HR ONCE on
   screen. It is never emailed and never shown again; only its hash is stored.
   HR hands it to the candidate at the interview. HR can generate a new one,
   which replaces the old.
4. The account expires 14 days after creation (a setting). HR can extend it.
   After expiry the candidate cannot sign in.

No email of any kind is sent to a candidate.

## 3. Taking exams (exam device only)
A candidate can sign in only at a registered exam device. He has no employee
portal, no tracker, no survey, no questionnaires.

1. He enters his email and temporary password.
2. He enters the candidate code that HR reveals for him.
3. He sees the list of exams assigned to him and chooses which one to take.
4. Intro, start, exam, review, submit: exactly the spec 013 exam screens.
5. After submitting he returns to his exam list and can take the next one, as
   long as the code is still valid. Each assigned exam can be taken once.
6. No score is ever shown to him, on the device or anywhere else.

Candidate code (differs from the employee code in spec 013):
- One code covers ALL the candidate's assigned, not-yet-taken exams.
- Bound to that candidate. Valid for 8 hours from the moment HR reveals it
  (a setting). Revealing a new code revokes the previous one.
- Stored as a keyed hash only, like spec 013 codes. The same wrong-code limit
  applies.
- The employee flow in spec 013 (one code per exam, one use, 15 minutes) is
  unchanged.

The 15-minute rule for an exam opened but not started applies per exam: that
exam returns to his list while the candidate code is still valid.

The exam device shows a short notice before the first exam: what is collected
(his answers and scores), who sees it (HR and the leader of the team applied
to), and that it is deleted six months after a "not hired" decision.

## 4. Who sees what
| | Candidate | Leader of the team applied to | HR / General Admin |
| --- | --- | --- | --- |
| Candidate details | - | name, position, interview date | all |
| Scores, section scores, pass / not yet | never | yes | yes |
| Correct answers / keys | never | never | yes |
| Add, edit, assign exams, password, code, outcome | - | no | yes |

A team leader sees only candidates whose "team applied to" is one of his teams.

## 5. Outcome
- **Hired:** one action converts the candidate into a normal employee: status
  becomes `invited`, the usual invitation email is sent so he sets his own
  password, he is added to the team applied to, the temporary password and any
  candidate code are cleared, and his exam results stay on his record.
- **Not hired:** sign-in is disabled at once. His personal details, attempts
  and results are deleted automatically six months later (a setting), with an
  audit entry that names no answers. If no outcome is recorded, the six months
  count from the account's expiry date.
- HR can delete a candidate earlier, with confirmation and an audit entry.

## 6. Where a candidate must NOT appear
Audit every query on employees. On this branch 25 queries in 18 backend files
filter `Employee.status == "active"`, and others use `!= "deleted"`,
`!= "archived"`, `not_in(HIDDEN_EMPLOYEE_STATUSES)` or
`in_(["active", "invited"])`; the second group would let a new status through.
A candidate must be absent from:
- employee portal sign-in and the desktop-to-portal handoff;
- tracker enrolment, device tokens, sessions, screenshots;
- attendance, timesheets, payroll, deductions, leave balances and requests,
  shift reschedules, meetings;
- dashboards, reports, headcount and the default People list (candidates have
  their own tab);
- team membership, projects and tasks;
- the staff survey (eligibility, participation, reminders), open-assessment
  rollout, check-ins, capture pause;
- AI development plans, the exam catalogue and exam requests;
- every notification channel and every email.

## 7. Screens
- People page: "Add candidate" button and a "Candidates" tab listing name,
  position, team applied to, interview date, exams done / assigned, days left,
  outcome.
- Add candidate dialog (section 2), ending on a one-time panel showing the
  temporary password with a copy button and a clear "shown once" warning.
- Candidate detail: details; assigned exams with status; results; actions:
  add exam, reveal code (with expiry), new temporary password, extend expiry,
  mark hired, mark not hired, delete.
- Team leader: read-only candidate list and results for his teams.
- Exam device: after the code, an exam list screen with one card per assigned
  exam (title, subject, level, time limit, taken or not).

Load and follow the frontend-design skill for all of these and match the
spec 013 screens.

## 8. Rules that stay from spec 013
Registered exam device required; timer never pauses; autosave; auto-submit at
the deadline; one attempt per assignment; HR can reset an attempt with a reason;
answer keys never leave the server for anyone but HR; every reveal, password
generation, outcome and deletion is audited without recording the secret.
