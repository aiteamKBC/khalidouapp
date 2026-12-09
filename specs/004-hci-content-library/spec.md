# Kit 004: Source-controlled assessment content library

Date: 2026-12-08, Africa/Cairo. Historical increment: implemented, released and verified.
Current integrated coverage and execution: [kit status](../000-hci-intake/kit-status.md).
The scope below describes this increment, which later kits extend.
Batch branch: `feat/hci-foundation-profiles-bank`, based on main `a8d2988949825b4b0580a7ac24c2f9d5435afcb0`.

The owner explicitly requested completing the next three kits together, with full verification. Kit numbers split roadmap phases: 002/003 implement the foundation/profile phase; 004 implements the content/version part of the next phase. This does not mean all five scientific modules or employee delivery are implemented.

## Scope

Implement the administrative content library with instruments, module/classification, immutable published versions, provenance, original item IDs, references and scoring methodology records. Draft editing, review submission, explicit publication and retirement are separate actions. Publication makes a content version available in the library; it does not enable employee assessment collection or claim scientific validation. Assessor answers/rubrics are stored separately, encrypted with a purpose-specific context derived from the existing configured encryption root, and exposed only through separate explicitly authorized operations. Source originals and keys stay outside Git, public bundles and Lovable. Source refresh creates a new draft rather than rewriting published versions.

## Acceptance criteria

- FR-001: Company-scoped bounded library/version queries and explicit content capabilities; no automatic authority from HR/global admin roles.
- FR-002: Preserve original IDs, wording/options, references, source hashes/version and methodology; do not generate missing scientific material.
- FR-003: Published/retired versions are immutable. Stale revision, invalid lifecycle, duplicate IDs and incomplete provenance are rejected.
- FR-004: Normal list/detail responses never select/decrypt/serialize assessor payloads; explicit owner-granted assessor access has its own endpoint and audit.
- FR-005: Source approval/rights/validation state is explicit. Missing source evidence remains a draft/review issue, never a fabricated validation claim.
- FR-006: No participant attempts, scoring engine, campaigns, anonymous collection or workforce decision automation in this kit.

## Common boundaries

Extend the existing modular monolith and configured database. Routes authenticate/validate/delegate; services own scoped SQL; pure validation has no infrastructure imports. React components consume feature query/action adapters. Preserve identity-scoped caches, cancellation and bounded lazy reads. English interface, unchanged stored names, readable light/dark and reduced-motion behavior. No tracking/sync modification or desktop installer publication.

## Verification

Use independent expected outcomes for company/team isolation, denied operations, persistence/conflicts and immutable versions. Test the real API and assembled browser, including loading/error/retry, account/employee changes and request budgets. Review with Kit Review; retain actual failures/unrun coverage. Requested publication uses the existing exact-source all-suite gate, backups and recovery procedure. No real environment reset or demo seed.
