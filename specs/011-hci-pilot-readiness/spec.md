# Pilot handoff and outstanding governance

Status: handoff prepared; programme and live pilot INCOMPLETE.
Branch: `feat/hci-assessment-workflows`, base `e12105bc99e7db75e4de2860e2a7081f766c8f18`.

## Scope

Prepare an honest human-test handoff. Collection is off by default. No production rollout, actual employee survey invitation or automatic source publication is included in this implementation request. Anonymous and MWB collection are not implemented/approved.

## Acceptance

Owner-selected pilot cohort/purpose, source fidelity/rights approval, language/media/rubric review, confidential capture exclusion, consent/access/retention/care procedures, final design integration and observed human acceptance.

## Common boundaries

Reuse existing employee identities, database and modular monolith. Preserve HR/tracker behavior. Routes authenticate/validate/delegate; services scope SQL; domain rules remain pure. UI uses scoped query/action adapters with cancellation and bounded lazy reads. Real sources/assessor packages stay private and out of Git. Human design acceptance and scientific/privacy approval are distinct from software tests.
