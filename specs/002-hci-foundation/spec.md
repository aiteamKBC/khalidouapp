# Kit 002: HCI foundation and explicit access

Date: 2026-12-08, Africa/Cairo. Historical increment: implemented, released and verified.
Current integrated coverage and execution: [kit status](../000-hci-intake/kit-status.md).
The scope below describes this increment, which later kits extend.
Batch branch: `feat/hci-foundation-profiles-bank`, based on main `a8d2988949825b4b0580a7ac24c2f9d5435afcb0`.

The owner explicitly requested completing the next three kits together, with full verification. Kit numbers split roadmap phases: 002/003 implement the foundation/profile phase; 004 implements the content/version part of the next phase. This does not mean all five scientific modules or employee delivery are implemented.

## Scope

Reuse existing admin/company/team identities. Add a bounded HCI context, explicit HCI grants, department directory and HCI navigation. The owner/super-admin manages HCI grants; ordinary HR authority does not grant content or assessor access. Existing People view grants can supply ordinary profile/directory visibility within the existing data scope. A custom no-access administrator receives no HCI data. Company-wide configuration writes require company scope. Departments are assigned explicitly, never inferred from job title or team name. Assessments/anonymous/well-being collection remain disabled in this increment.

## Acceptance criteria

- FR-001: Authenticated context returns only capabilities, scope and collection-disabled state; no roster, bank, answers or scores.
- FR-002: Company-scoped department create/edit/archive, pagination/search and optimistic revision checks; inactive departments cannot be newly assigned.
- FR-003: Explicit HCI grant management is owner-only, company-scoped, validated and audited without secret payloads.
- FR-004: Shared HCI shell is English-only, uses the approved original brand/theme and bounded lazy navigation.
- FR-005: Additive migration, no employee duplication, no HR/tracking connection replacement; verify upgrade/downgrade on the approved disposable fixture.

## Common boundaries

Extend the existing modular monolith and configured database. Routes authenticate/validate/delegate; services own scoped SQL; pure validation has no infrastructure imports. React components consume feature query/action adapters. Preserve identity-scoped caches, cancellation and bounded lazy reads. English interface, unchanged stored names, readable light/dark and reduced-motion behavior. No tracking/sync modification or desktop installer publication.

## Verification

Use independent expected outcomes for company/team isolation, denied operations, persistence/conflicts and immutable versions. Test the real API and assembled browser, including loading/error/retry, account/employee changes and request budgets. Review with Kit Review; retain actual failures/unrun coverage. Requested publication uses the existing exact-source all-suite gate, backups and recovery procedure. No real environment reset or demo seed.
