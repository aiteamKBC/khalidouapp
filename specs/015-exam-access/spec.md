# Spec 015: exam access without exam devices

Owner decisions of 14 Dec 2026. Builds on specs 013 and 014 and on the
assignment rules (owner request 13 Dec, part C). Everything stays behind
`ASSESSMENTS_ENABLED` (and `CANDIDATES_ENABLED` for candidates).

Section 7 of the owner's brief was left out on purpose (owner, 14 Dec): no
change to screenshots during exams in this spec.

## 1. Exam devices are removed

- No device pairing, no device credential (`X-Exam-Device`), no Exam devices
  page and no device routes. Nothing answers "this device is not registered".
- Exams open in any browser at one link: `/exam`. `/exam-station` redirects
  to `/exam` (old bookmarks keep working).
- `assessment_exam_devices`, `hci_assignments.exam_device_id`,
  `assessment_exam_station_sessions.device_id` and
  `assessment_exam_codes.redeemed_device_id` are kept for history and no
  longer written. No data is dropped.

## 2. Candidates: email and password only

- The candidate code is removed: no generation, reveal, redemption or 8-hour
  window. `assessment_candidate_codes` stays for history.
- A candidate signs in at `/exam` with email and the generated password and
  sees the list of exams assigned to him. He never sees a result: after a
  submit he sees only the thank-you screen and returns to the list
  (unchanged from spec 014).
- Sign-in works while the account is active (14 days, no outcome) **and** at
  least one assigned exam is not yet submitted. When the last one is
  submitted the session ends and sign-in is refused, with the same answer as
  a wrong password (nothing reveals that the account exists).
- An exam already running when the account expires still finishes (spec 014
  decision, kept).
- The password is generated, shown to HR once and never emailed (unchanged).
- **Reset password** (HR): makes a new password, the old one stops working at
  once, and every open exam session of that candidate ends. Audit-logged
  (`candidate_password_reset`). A running attempt keeps its saved answers and
  its deadline; the candidate signs in again with the new password.

## 3. Employees: own login, then one code, then a list

1. At `/exam` the employee signs in with his Khaliduo email and password.
   If this browser already holds a valid Khaliduo employee portal session,
   the page offers "Continue as <name>" and skips the password step.
2. He types the code HR revealed. **One code per employee**, covering every
   exam that is ready for him at the moment HR reveals it: approved requests
   and exams assigned directly (rules with delivery "assigned").
3. The code must be entered within 15 minutes of reveal and is single-use.
   Wrong codes keep the existing lock: 5 wrong codes per employee within 15
   minutes locks code entry (`EXAM_CODE_LOCKED`).
4. After the code he sees the list of those exams and opens them one at a
   time. The list stays open until all of them are submitted. Exams made
   ready after the reveal are not on it and need a new code.
- Revealing a new code revokes the employee's earlier unused code.
- The exam session is separate from the portal session: ending or closing it
  never signs him out of Khaliduo, and a portal session alone never opens an
  exam (the code is always needed).

## 4. Sessions and sign-in protection

- One active exam session per person. A new sign-in ends the older session
  (`replaced`). A running attempt carries over to the new session with its
  saved answers and its original deadline; for an employee the code's list
  carries over too.
- HR page **Codes & sessions**: exams ready for a code (reveal per employee),
  and the active sessions with person, kind, exams left and started at, with
  **Close session** per person. Closing ends the session and, for an
  employee, the code's list (he needs a new code); a running attempt keeps
  its answers and deadline and is submitted at the deadline as today.
  Audit-logged (`exam_session_closed`).
- `/exam` is public, so:
  - 5 wrong passwords for one email within 15 minutes locks exam sign-in for
    that email for 15 minutes. The count is keyed by an HMAC of the
    lower-cased email, so unknown emails lock exactly like real ones.
  - Per-IP rate limit on sign-in (existing `enforce_rate_limit`).
  - One error text for unknown email, wrong password, refused candidate and
    locked account during the lock window: "Email or password is incorrect."
    while not locked; "Too many attempts. Try again in 15 minutes." once the
    email is locked (shown for every email at that point, real or not).
  - No answer reveals whether an email belongs to a candidate or an
    employee before a successful sign-in.

## 5. Leaving the exam page

- During a started attempt the page counts each time the tab loses
  visibility or focus, and the total seconds away. It reports the running
  totals with each autosave and at submit. The server keeps the larger value
  (totals never go down) on `hci_assignments.exam_leave_count` and
  `exam_leave_seconds`.
- HR only, on the answer sheet: "Left the exam page 4 times, 2 min 10 s in
  total" (or "Did not leave the exam page"). Never shown to the person, a
  team leader, or in any candidate or employee response; no warning or
  penalty.

## 6. Bulk assignment

- "Assign tests" accepts several tests at once, for one person, several
  people or a team.
- It creates one rule per test in the existing engine: delivery "assigned",
  approval none, ready at once (no request, no approval). Before saving it
  shows how many people it reaches and asks for confirmation (always, and
  the existing >50 / everyone confirmation still applies).
- Limits (server): HR and General Admin anyone; a team leader only people in
  teams he leads, only tests he wrote, never candidates, never "everyone".
- The request-and-approval flow stays for optional exams an employee picks.
- Entry points: People page (tick people), a person's page, a team's Tests
  tab.

## 8. Marking

- AI marking after submit starts from the new exam submit path, including
  submits made because time ran out (on any exam call after the deadline and
  at sign-in). The worker stays as a safety net.

## Tests

Written and run file by file (the owner runs the full suites):
candidate signs in with password alone and sees his list; sign-in closes
after the last submit; reset password ends old sessions; employee with a
portal session skips the password but still needs the code; one code lists
all ready exams and none made ready later; a second sign-in takes over
without losing answers or time; lockout after 5 wrong passwords; identical
error for unknown email; tab-leave count stored and HR-only; bulk assign by
HR and by a leader inside and outside his limits; no route still requires a
device; AI marking starts when time runs out. `e2e/web/assessments.spec.ts`
and `candidates.spec.ts` follow the new journeys.
