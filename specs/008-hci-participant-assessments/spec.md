# Employee assessment experience

Status: implemented scoped software / verification in progress; whole-programme prerequisites remain open.
Branch: `feat/hci-assessment-workflows`, base `e12105bc99e7db75e4de2860e2a7081f766c8f18`.

## Scope

Own assignments, explicit consent/language, server deadline, encrypted saves, resume, conflict recovery and immutable submission. No anonymous response through identity-linked attempt routes. English application chrome; original questionnaire languages only.

## Acceptance

Real authenticated API/browser journey, save/reload, network failure and local preservation, wrong employee/admin denial, no source-key payload, expired attempts, withdrawal and source figure ownership.

## Common boundaries

Reuse existing employee identities, database and modular monolith. Preserve HR/tracker behavior. Routes authenticate/validate/delegate; services scope SQL; domain rules remain pure. UI uses scoped query/action adapters with cancellation and bounded lazy reads. Real sources/assessor packages stay private and out of Git. Human design acceptance and scientific/privacy approval are distinct from software tests.
