# Kit Review: existing employee profiles

Target: the same three-kit batch and exact-source release identity described in kit 002's review. **READY_FOR_REVIEW; release gate/CI/publication pending.**

Independent HTTP expectations establish reused employee identity, no metadata writes on reads, exact exposed property allowlist, company/team/capability boundaries, exclusion of archived employees and preservation of HR fields. Saves require the loaded revision, validate active same-company departments and serialize first metadata creation by locking the existing employee.

The real PostgreSQL concurrency case issues two simultaneous revision-zero saves: exactly one succeeds, one conflicts, the stored revision is one and only the accepted change is audited. A separate archive/assignment race checks serializable outcomes. These are actual PostgreSQL row-lock observations, not SQLite concurrency claims.

Browser journeys save a profile, cause an external conflicting edit and reload the authoritative values. A held broad-scope response is released after switching the tab to a team-lead account; the excluded employee is never displayed. Query namespaces and pre/post action guards include actual session identity as well as generation, including cross-tab replacement. Cleanup cancels/removes obsolete resource namespaces.

Resolved findings: generation alone did not express cross-tab ownership, and a post-invalidation ownership check was needed before updating query cache. The final adapters guard these boundaries. Department archive/assignment reads now lock the department as well. The profile editor preserves a revision snapshot so a background update cannot authorize overwriting it with stale local fields.

A real browser reconnect probe also demonstrated that a transient background read error unmounted an editor and lost its unsaved selections. The scoped frame/editor now keeps already loaded same-identity data with refresh warnings; a failed conflict reload does not replace selections with an old cached response. Regression coverage exercises transient failure, recovery and authoritative denial, which still hides the cached profile. The earlier all-suite attempt was interrupted before source changes and is not release evidence; the final gate is rerun on the corrected source.

Evidence lives in the HCI API tests, `e2e/tools/test_hci_postgres_concurrency.py` and actual browser tests. The final all-suite report must match the final source. No salary, attendance, activity classification, recorded-time compensation or native tracker behavior changes. Assessment assignments/results remain later scope and are labelled accordingly.
