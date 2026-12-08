# Campaigns, allocation, calendar and retention

Status: implemented scoped software / verification in progress; whole-programme prerequisites remain open.
Branch: `feat/hci-assessment-workflows`, base `e12105bc99e7db75e4de2860e2a7081f766c8f18`.

## Scope

Published versions, purpose, consent, window, explicit retention, revision/idempotency. Bounded scoped allocation and maintenance. Calendar proposals use Europe/London and calendar days; reminders are in-app only. Opt-in PCO/ASP/CPR and approved confidential recurrence use a separate bounded worker; production worker configuration remains an operator action.

## Acceptance

Foreign audience denial, repeat allocations, request-key conflicts, aware times, weekend/DST rules, bounded maintenance, retention of closed campaigns.

## Common boundaries

Reuse existing employee identities, database and modular monolith. Preserve HR/tracker behavior. Routes authenticate/validate/delegate; services scope SQL; domain rules remain pure. UI uses scoped query/action adapters with cancellation and bounded lazy reads. Real sources/assessor packages stay private and out of Git. Human design acceptance and scientific/privacy approval are distinct from software tests.
