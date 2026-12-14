# Candidate journey (spec 015)

How a job candidate takes exams during an interview, from HR adding him to the
outcome. Candidates are not staff: no tracker, no employee portal, no email.
Everything stays behind `ASSESSMENTS_ENABLED` and `CANDIDATES_ENABLED`, and only
HR (HR and General Admin) can add or change a candidate. A team leader of the
team applied to can read the candidate and his results, never change them.

Since spec 015 there are no exam devices and no candidate code. The candidate
signs in with his email and a temporary password at one link, `/exam`, in any
browser. `/exam-station` redirects there for old bookmarks.

## 1. HR adds the candidate

People, **Add candidate** (or Assessments, Candidates). HR enters the name,
email, position, the team applied to (optional), the interview date (optional)
and picks the published exams he should take.

Saving creates the candidate and shows a **temporary password once**, with
**Copy password**. It is never emailed and never shown again. If it is lost,
HR resets it (step 6).

## 2. HR assigns the exams

The exams picked when adding him are assigned at once. On his page HR can
**Add exam** later, or **Remove exam** while it has not been started.

## 3. HR gives him the email and password

At the interview HR gives him the email he was added with and the temporary
password, and tells him to open `/exam` in any browser. He needs no code.

## 4. The candidate signs in at /exam

- He signs in with email and password and first sees the notice (what is kept,
  who sees it, when it is deleted). He presses **I understand**.
- He sees **Choose an exam**: the list of exams assigned to him. He opens them
  one at a time, in any order. Each can be taken once.
- He has one exam session. Signing in again (another tab or browser) ends the
  older session; an exam already running carries over with its saved answers
  and its original deadline.
- A wrong password, an unknown email, a closed account and a refused
  candidate all get the same answer: "Email or password is incorrect."
  After 5 wrong passwords for one email within 15 minutes, sign-in for that
  email is locked for 15 minutes: "Too many attempts. Try again in 15 minutes."

## 5. He takes the exams and sees only thank-you screens

- Answers save automatically; the timer runs on the server.
- After each submit he sees only "Thank you, your answers were submitted" and
  goes back to his list. **He never sees a score, a pass mark, a correct
  answer or a section score**, on any screen or in any response.
- The page counts how often he leaves the exam page and for how long. Only HR
  sees this, on the answer sheet ("Left the exam page 4 times, 2 min 10 s in
  total" or "Did not leave the exam page"). It is not shown to him or to a
  team leader, and there is no warning or penalty.

## 6. Sign-in closes

Sign-in works while both are true:

- the account is active (14 days from creation by default, no outcome yet);
- at least one assigned exam is not yet submitted.

When he submits the last exam, the session ends and sign-in is refused (with
the same "Email or password is incorrect." answer). When the account expires,
sign-in is refused; an exam already running at that moment still finishes.
HR can **Extend** an expired account or **Add exam** to open it again.

**Reset password** (HR, on his page): the confirmation says the old password
stops working at once and any open exam session ends. HR then sees the new
password once, with Copy. An exam he had started keeps its saved answers and
its deadline; he signs in again with the new password to finish it.
Audit-logged as `candidate_password_reset`.

HR can also close his session from Assessments, **Codes & sessions**, **Close
session** (audit-logged as `exam_session_closed`). He can sign in again with
the same password.

## 7. Results and outcome

- HR and the leader of the team applied to see his results on his page; HR also
  sees each answer and the correct answer on the answer sheet.
- HR records the outcome:
  - **Mark hired**: he becomes an employee and gets the usual invitation email
    to set his own password. His temporary password stops working. His results
    stay on his record.
  - **Mark not hired**: sign-in at `/exam` is refused from then on (same
    generic answer). His details, answers and results are deleted
    automatically six months later. HR can delete him sooner.
