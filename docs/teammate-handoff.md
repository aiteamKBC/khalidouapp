# Teammate handoff

Reconciled **12 December 2026**. Use the latest `origin/main`. Product release
2.0.20 was merged through PR 36 at `d7cee6523d89ac90cfa33be0e42bab642c7b4cf0`;
later tooling/docs commits build on that source. This handoff does not publish
another installer or deploy services.

## Current scope

| Area | State and source of truth |
| --- | --- |
| HR administration | Direct HR entry, permitted dashboard/profile fallback and retired HCI bookmarks returning to HR. [Behavior](hr-only-admin.md) |
| Tracker/sync | Owner-scoped durable queues, current status separate from historical records and ownership-scan backoff. [Details](sync-backlog-inspection.md) |
| Images/storage | Storage reserve/admission, disposable HTTP-cache cleanup, employee image history and 30-day server/device expiry. [Storage](tracker-storage-history.md), [2.0.20](retention-sync-2.0.20.md) |
| HCI backend/data | Existing migrations, permissions, profiles, versioned content, employee delivery and stored data remain. [Programme evidence](../specs/000-hci-intake/kit-status.md) |
| HCI admin UI | **Deferred by the owner on 11 December.** Older components/scenarios are preserved, not current navigation. [Boundary](hr-only-admin.md) |
| Developer tooling | Optional [Kit Review](../skills/kit-review/SKILL.md) and [Spec Kit helpers](../.specify/README.md); neither changes production runtime |

Recorded activity and paid entitlement are separate. Preserve work facts and apply
existing approval/payroll policy. Image availability never creates work credit.
Scientific/source/pilot approvals remain distinct from software tests.

## Work and share safely

From a clean checkout, fetch, fast-forward `main` and create a feature branch:

```powershell
git fetch origin
git switch main
git pull --ff-only
git switch -c feat/your-change
```

To preserve another checkout's local work, use a separate worktree:

```powershell
git fetch origin
git worktree add -b feat/your-change ../khaliduo-your-change origin/main
```

Implement one scoped change, run appropriate checks, commit explicit paths, push
the branch and open a PR. Preserve CI and published history. Actual publication
uses the [existing release gate](../e2e/README.md).

Do not copy an old checkout over `main`, re-create existing migrations as new work,
or restore the HR/HCI chooser while resolving conflicts. Use current query/action
adapters, canonical HR identity, scoped caches and bounded reads.

## Older local work

The original `feat/admin-workspace-selector` checkout was based on `0089650`, with
205 changed files when inspected. Many were older copies of features released
from separate clean worktrees, not 205 unpublished commits or new features.

- Preserve newer application code, tests and migrations from `main`.
- Share the complete review-tool package and machine-neutral planning helpers.
- Reconcile documentation entry points instead of replacing later specs with old
  status reports. Historical acceptance/release records remain historical.
- Exclude the duplicate design ZIP, whitespace-only font-license edit and old
  active HCI browser test. Design sources are already tracked; retired admin
  scenarios belong in `e2e/deferred-hci/`.
- Archive superseded local work before preparing a clean checkout. The local
  archive is recovery material, not an application feature branch to merge.

## Environment and verification

Read [AGENTS.md](../AGENTS.md), [setup](manager-handoff.md),
[protected behavior](protected-rules.md) and [architecture](application-architecture.md).
Use the agreed environment; do not reset data, seed employees or switch database
connections merely to begin development. `scripts/local_dev.py` is optional when
an isolated environment is requested.

Keep source/assessor material, responses, credentials, images, signing keys and
diagnostic exports private and outside Git/public bundles. Installation/cleanup
claims need device evidence; a last tracking heartbeat alone cannot prove that a
computer is offline.

Use Python 3.12 and Node.js 24. Developer-tool checks are in `.specify/README.md`;
application checks and publication requirements remain in `e2e/README.md`.
