# Kickoff prompt for Claude Code — spec 014

Paste everything below the line into Claude Code, started in the repository root.

---

Build the "Candidate assessments" feature described in
`specs/014-candidate-assessments/spec.md` (in my main checkout
`E:\Kent\khalidouapp`). Read it fully first, together with `AGENTS.md` and
`specs/013-employee-assessments/spec.md` and `plan.md`, whose guardrails and
architecture rules apply here unchanged.

How to work:
- Start a new branch `feat/014-candidate-assessments` from
  `feat/013-employee-assessments` in a separate worktree (or from `main` if 013
  has been merged by then). Tell me which base you used.
- You, the lead, write the single migration and the contract first. Then run up
  to 3 parallel agents in their own worktrees: (A) backend: candidate records,
  temporary password, candidate code, exclusions audit, outcome and scheduled
  deletion; (B) HR and team-leader screens on the People page; (C) the exam
  device's exam-list screen and candidate notice.
- Load and follow the frontend-design skill for every screen. If it is not
  available, stop and tell me.
- Section 6 of the spec is the risky part: list every employee query you
  checked and what you changed, including the ones that do not filter on
  `active`.
- Everything sits behind `CANDIDATES_ENABLED` (default off).

Testing: write the tests, but DO NOT run them. Do not run pytest, the desktop
or web test suites, Playwright, or the quality gate. I will run them myself.
You may run only the type check and the architecture check. Say clearly in
your final message that the tests were written and not run.

Hard rules: no push to `main`, no merge, no force-push, no deploy, no installer,
nothing against the database in `backend/.env`, no secrets or candidate data in
Git or logs. The temporary password and the candidate code are returned once and
never logged, emailed or stored in plain text.

When you finish, push the branch and give me: what was built per screen, the
employee-query audit, the list of test files you added (unrun), the commands I
should run, and anything you were unsure about.
