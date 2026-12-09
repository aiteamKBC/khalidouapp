# Kit 003: Profiles for existing employees

Date: 2026-12-08, Africa/Cairo. Historical increment: implemented, released and verified.
Current integrated coverage and execution: [kit status](../000-hci-intake/kit-status.md).
The scope below describes this increment, which later kits extend.
Batch branch: `feat/hci-foundation-profiles-bank`, based on main `a8d2988949825b4b0580a7ac24c2f9d5435afcb0`.

The owner explicitly requested completing the next three kits together, with full verification. Kit numbers split roadmap phases: 002/003 implement the foundation/profile phase; 004 implements the content/version part of the next phase. This does not mean all five scientific modules or employee delivery are implemented.

## Scope

Add a paginated scoped HCI directory and employee detail using the existing employee ID. Return only permitted identity/development fields, excluding payroll, screenshots, passwords and individual anonymous participation. Development metadata stores explicit department, specialization and manually approved seniority; no score inference. Reads never create a profile. Missing metadata is shown honestly. Saving uses an expected revision, scoped ownership checks and a privacy-safe audit. The profile does not deliver assessments in this kit.

## Acceptance criteria

- FR-001: Directory search/filter/paging is bounded; company/team predicates are applied before counts and pagination.
- FR-002: Detail and edits validate the same company/employee scope, including foreign IDs and archived employees.
- FR-003: Department must belong to the same company and be active; metadata changes never alter HR financial/work profiles.
- FR-004: Version-conflicting or failed saves are visible; changing employee/identity clears previous detail while loading.
- FR-005: No automatic assignment, fake results, duplicate employee, inferred seniority or individual anonymous history.

## Common boundaries

Extend the existing modular monolith and configured database. Routes authenticate/validate/delegate; services own scoped SQL; pure validation has no infrastructure imports. React components consume feature query/action adapters. Preserve identity-scoped caches, cancellation and bounded lazy reads. English interface, unchanged stored names, readable light/dark and reduced-motion behavior. No tracking/sync modification or desktop installer publication.

## Verification

Use independent expected outcomes for company/team isolation, denied operations, persistence/conflicts and immutable versions. Test the real API and assembled browser, including loading/error/retry, account/employee changes and request budgets. Review with Kit Review; retain actual failures/unrun coverage. Requested publication uses the existing exact-source all-suite gate, backups and recovery procedure. No real environment reset or demo seed.
