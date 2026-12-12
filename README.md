# Khaliduo

The active product is the HR web application, FastAPI backend and Windows tracker.
Start new work from the latest `origin/main`.

Read [AGENTS.md](AGENTS.md), [the teammate handoff](docs/teammate-handoff.md),
[manager setup](docs/manager-handoff.md) and
[application architecture](docs/application-architecture.md).

## Current product state

- Administration opens HR directly. HCI administration is deferred; old
  `/workspace` and `/hci` URLs return to HR. [Current behavior](docs/hr-only-admin.md).
- HCI backend, schemas, stored data, shared employee profiles and existing employee
  participation remain preserved. Historical HCI specifications do not authorize
  restoring its administrative interface.
- Desktop **2.0.20** includes current-sync status, retained-record handling, storage
  protections and **30-day screenshot retention** on server and device.
  [Retention/sync](docs/retention-sync-2.0.20.md), [storage/history](docs/tracker-storage-history.md).

Installer availability does not prove installation or cleanup on a particular device.

## Start a feature

From a clean checkout:

```powershell
git fetch origin
git switch main
git pull --ff-only
git switch -c feat/your-change
```

Preserve a dirty checkout before switching. The [handoff](docs/teammate-handoff.md)
includes a separate-worktree alternative. Keep commits and PRs focused. Never
force-push or rewrite published history; `main` synchronizes with Lovable.

| Component | Source |
| --- | --- |
| Active web app | `frontend/admin-dashboard` |
| Backend | `backend/app` |
| Windows tracker | `frontend/desktop-agent` |
| Isolated integration tests/release validation | `e2e` |

Use Python **3.12**, Node.js **24** and the supplied private environment. Keep
credentials, employee data, screenshots and signing keys outside Git. For web-only
work, use the configured API and run:

```powershell
npm ci --prefix frontend/admin-dashboard
npm run dev --prefix frontend/admin-dashboard -- --host 127.0.0.1
```

Open Vite's printed URL. Backend setup and optional isolated development are in
[manager setup](docs/manager-handoff.md). Backend startup runs screenshot-retention
maintenance on its configured database; start it only within that agreed scope.

## Checks and developer tools

Run checks appropriate to the change and inspect failures/skips. Existing app CI
remains required. Production publication uses the existing tools and a passing
exact-source all-suite report: [e2e/README.md](e2e/README.md).
This tooling/documentation integration does not deploy the app or publish an installer.

- [Kit Review](skills/kit-review/SKILL.md): optional evidence-based review instructions
  and standalone helper tests; installing it into an agent is optional.
- [Spec Kit helpers](.specify/README.md): optional spec/plan/tasks templates and
  PowerShell helpers; no agent slash commands are installed.
- [Specification index](specs/README.md): current decisions and historical HCI evidence.
- [Design reference](design/khaliduo-system/README.md): a fictional standalone prototype,
  separate from integrated product behavior.
