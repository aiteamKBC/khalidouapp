# Cross-feature Kit Review and regression verification

Status: scoped software implemented; current coverage, follow-up corrections and final-source execution are tracked in [kit status](../000-hci-intake/kit-status.md). Actual live content/pilot prerequisites remain separate.
Branch: `feat/hci-assessment-workflows`, base `e12105bc99e7db75e4de2860e2a7081f766c8f18`.

## Scope

Review the changed source against requirements with focused backend/frontend/security/scientific-data checks and the existing disposable PostgreSQL/browser harness. Keep every actual failure and coverage limit visible.

## Acceptance

Architecture, typing, complete affected API tests, real PostgreSQL migrations/concurrency, browser workflow/recovery and unaffected tracking contracts. Passing technical tests does not approve the rejected/new visual design.

## Common boundaries

Reuse existing employee identities, database and modular monolith. Preserve HR/tracker behavior. Routes authenticate/validate/delegate; services scope SQL; domain rules remain pure. UI uses scoped query/action adapters with cancellation and bounded lazy reads. Real sources/assessor packages stay private and out of Git. Human design acceptance and scientific/privacy approval are distinct from software tests.
