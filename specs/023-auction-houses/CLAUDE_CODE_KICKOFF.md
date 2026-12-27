# Kickoff prompt for Claude Code — spec 023, auction houses

Paste everything below the line into Claude Code, started in the repository
root `E:\Kent\khalidouapp`.

---

Build the "Auction houses" feature described in
`specs/023-auction-houses/spec.md` and `specs/023-auction-houses/plan.md`. Read
both fully first, together with `AGENTS.md` and
`specs/013-task-points-auctions/` (the feature this replaces). Where 023 and
013 disagree, 023 wins.

This is a large feature in ten milestones, M0 to M9, listed in plan.md section
6. Work through them in order. Do not start a milestone before the previous one
is finished and I have answered.

How to work:
- One branch for the whole feature: `feat/023-auction-houses`, created from
  `feat/023-m0-design`. Build every milestone on it and push to it when each
  milestone is done. Never open a pull request; the owner opens one when
  ready to merge. Use a separate worktree.
- Design the settings screens at the start of M1, and the bulk, split, routine,
  helper and strike screens at the start of their own milestones. Show each to
  the owner before building it.
- For each milestone, you, the lead, write all migrations and the shared
  contract first, alone. Then run up to 5 parallel agents in their own
  worktrees, split as in plan.md section 7.
- Everything sits behind `AUCTION_HOUSES_ENABLED` (default off). While it is
  off, the existing system, including `TASK_POINTS_ENABLED`, which is on in
  production, must behave exactly as it does today. Build new modules beside the
  old ones. Do not remove or change old code before M8.
- Every rule in the spec is a setting resolved through the settings engine in
  plan.md section 4 (company → house → task). If you find yourself writing a
  rule as a constant, make it a setting. Only the task title is fixed as
  required.
- Every milestone delivers its dashboard, employee portal and desktop screens
  together. Employee screens are built once and shown both in the portal and
  inside the tracker window.

Design (this matters to me as much as the logic):
- Load and follow the frontend-design skill, and any other design or UI/UX
  skill you have, for every screen. If the frontend-design skill is not
  available, stop and tell me.
- M0 is design only: visual direction, shared components, and clickable
  versions of the key screens listed in plan.md, in light and dark, English and
  Arabic (right-to-left). I want it impressive, not a plain admin panel.
  **Stop after M0 and wait for my approval.** Nothing in M1 onward is built
  before I approve.
- Each later milestone ends with a design review against the approved M0
  direction. M9 is a full polish pass.

Risky parts, report on each explicitly:
- Sealed bids: list every endpoint and query that can return bid data and show
  that an employee can only ever get his own bid and the count of bidders.
- Scope: list every task query you changed from team scope to house scope.
- Tracking without a task (M1): show that removing the General Work fallback
  changes only which task a session links to, and nothing about how time,
  attendance or payroll are counted.
- M8 deletion: a separate migration that unlinks `work_sessions`, `screenshots`
  and `meeting_records` from tasks and projects before deleting them. Tracked
  hours and screenshots are never deleted. Do not write or run M8 until I say
  the new system is in use.

Testing: write the tests in every milestone, but DO NOT run them yet. Do not
run pytest, the desktop or web test suites, Playwright, or the quality gate.
During a milestone run only the type check and the architecture check, and say
clearly in the final message that the tests were written and not run. Record
every test file you add or change, and the command that runs it, in
`specs/023-auction-houses/final-test-run.md`. After the last milestone, when I
ask, you run every suite on that list (backend, dashboard, tracker, end-to-end)
and fix what fails. I do not run the tests myself. The Windows notification
click stays on that list until it is verified.

Hard rules: no push to `main`, no merge, no force-push, no deploy, no installer
publication, nothing against the database in `backend/.env`, no secrets or
employee data in Git or logs. Do not touch attendance, payroll, accrual, idle,
clock or screenshot-capture logic.

At the end of each milestone, push the branch and give me: what was built per screen, the reports listed
under "Risky parts" that apply, the settings keys added, the test files added
(unrun, also recorded in `final-test-run.md`), and anything you were unsure about or that the spec left open
(plan.md section 8). Then wait.

M0, M1 and M2 are approved. Continue from the milestone the owner names.
