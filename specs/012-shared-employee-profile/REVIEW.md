# Shared employee profile — scoped review

Target: the owner's continuing server QA. Comparison base:
`14ac9b2009813679c8ffd4d0e1d2a8ee42698270`. Depth: focused deep, because
employee identity/scope, migration preservation and allocation snapshots change.

## Requirement to behaviour

| Requirement | Reviewed implementation and verification |
| --- | --- |
| One source of employee facts | `employee_profiles.profile_source` projects explicit Employee columns and actual active TeamMember/Team membership; HCI reads it directly. No GET creates metadata. |
| No guessed department | All current memberships determine the primary before viewer-specific redaction. Zero/multiple memberships resolve to no primary unless an explicit valid HR primary exists. API tests cover foreign, archived, removed and hidden teams. |
| HR authority owns updates | Canonical PATCH requires `people.manage` and `people.view`, employee company/team scope and locked revision. Primary-team changes additionally require company scope and actual membership. The compatibility HCI PUT delegates to this same writer; HCI grants alone cannot edit HR facts. |
| No duplicate hierarchy | HCI department reads project HR Teams. Old create/edit endpoints return an actionable conflict, and the UI links to HR Teams. Assessment eligibility stays an HCI policy on the actual HR team. |
| Preserve existing data | Migration 74 copies existing explicit classification/revision/time once and retains old HCI records. It changes no titles, memberships, account identity, tracking facts, source questions, ciphertext, score rules or released reports. Unlinked legacy departments are never guessed from names. |
| Frozen allocation/report history | Only new allocations read current HR facts. Reference rows retain historical foreign keys; new references are created on explicit policy/allocation writes, with the HR Team ID. Existing assignment packets and released report payloads are not rewritten. |
| Bounded requests and caches | HCI directory uses one SQL statement plus count with correlated membership resolution, not per-row requests. HR professional data loads only on its tab; membership search is debounced and paged at 25. Cache/editor identity includes account, authority/scope and auth generation. |
| Recoverable editing | Stale saves conflict; failed saves retain input; transient read refresh failures retain the mounted form; authoritative denial blocks cached data. Mutations have an immediate submission guard and navigation warns about unsaved edits. |

## Review corrections

- Previous tests assumed independent HCI departments/profiles. The changed
  requirements now exercise real HR team creation and membership first. No helper
  silently grants membership while saving an assessment profile.
- Aggregate fixtures explicitly keep the same frozen department cohort when
  testing a mean or differencing protection. Expected means, cohort sizes and
  privacy assertions are unchanged; legacy unlinked department fixtures remain.
- Allocation and policy writers lock HR teams in the same order, rather than
  taking opposite reference/team locks. Employee metadata uses NO KEY UPDATE so
  tracking foreign-key KEY SHARE remains compatible. Real PG concurrency checks
  cover tracking progress and competing profile revisions.
- Editor identity resets across authority changes. Transient refresh errors and
  authorization denial preserve local edits without keeping forbidden data visible.

## Evidence and limits

Executed during implementation: scoped API tests (24 passing after fixing a
legacy fixture's missing actor and preserving explicit aggregate cohorts),
dashboard TypeScript and architecture boundaries. Earlier failed runs remain
failures; they are not counted as release evidence.

The required final all/quick gate, including disposable PostgreSQL migrations and
real browser journeys, must pass on the exact final source before deployment.
Its machine report and the separate closeout review bind the final runtime result
to source. This checked-in review alone is **INCOMPLETE for release** until that
report exists. It is not a claim of production capacity, full penetration testing,
screen-reader certification or human design acceptance.

## Rollout and recovery

Use the existing deployment script with its exact-source quality report and a
fresh database/config backup. Migration 74 is additive. Prefer a code rollback
that keeps the additive schema; full database restore is an operational recovery
decision because new employee changes must not be discarded. The schema downgrade
copies values back only for legacy profile rows that already exist; it cannot
preserve every new professional profile. No desktop installer is part of this fix.
