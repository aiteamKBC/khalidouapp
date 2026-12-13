# Kickoff prompt for Claude Code

Paste everything below the line into Claude Code, started in the repository root.

---

You are the lead engineer for the "Employee assessments" feature in this
repository (Khaliduo). Planning is finished and agreed with the owner. Your job
is to build it completely.

Read these first, in this order, and treat them as the source of truth:
1. `AGENTS.md`
2. `specs/013-employee-assessments/spec.md` (agreed behaviour)
3. `specs/013-employee-assessments/plan.md` (guardrails, architecture, waves, agent split)
4. `specs/013-employee-assessments/development-plan-prompts.md`
5. `docs/application-architecture.md`, `docs/protected-rules.md`, `docs/hr-only-admin.md`

How to work:
- Use your strongest capabilities throughout. Plan before you edit, keep a
  task list, and think hard about the security-sensitive parts (exam device
  identity, one-use codes, answer-key access, anonymous survey storage).
- Do Wave 0 from `plan.md` yourself first, including every database migration
  for the whole feature and a `contracts.md`, and commit it.
- Then run parallel subagents for Wave 1: at least 3 and at most 5 at a time,
  each in its own git worktree and branch, using the agent split in `plan.md`.
  Give each agent its scope, the contract, the guardrails and the checks it
  must pass. Do not let agents create Alembic migrations; schema changes come
  back to you.
- For every screen, load and follow the frontend-design skill before writing
  UI. If that skill is not available in this session, stop and tell me so I can
  install it. Match the existing design tokens and components in
  `frontend/admin-dashboard`, and give the exam-device screens (X1 to X6) the
  most care: calm, full screen, obvious timer, impossible to get lost in.
- Merge the agent branches into the integration branch yourself, resolve
  conflicts, then do Wave 2 integration and the full verification in `plan.md`.

Hard rules (from `plan.md` section 0):
- Work in a separate worktree on a feature branch from the latest `origin/main`.
  Do not touch my main checkout's uncommitted changes.
- Never force-push, never push to `main`, never merge the pull request.
- Never deploy, never publish an installer, never run the production workflow.
- Never run the backend, Alembic, seeds or imports against the database in
  `backend/.env`. Use `scripts/local_dev.py` or the e2e stack only.
- Never print or commit secrets, employee data, answer keys or the SharePoint
  source documents. The OpenAI key is read from `OPENAI_API_KEY` on the backend.
- For changes in sensitive areas, give me the Arabic warning the repo requires,
  then continue.
- Do not report a check as passed unless it ran and passed.

When you finish, open a pull request and give me: what was built per screen,
what was changed in existing behaviour, which old HCI tests you rewrote or
retired, the path of the quality report, anything you could not verify, and the
open points from `plan.md` section 7 with your recommendation for each.

If something in the spec is ambiguous or contradicts the code, ask me before
choosing, unless `plan.md` already gives a default.
