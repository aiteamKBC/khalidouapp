# Backend, API and persistence lens

Read for affected endpoints/services/jobs; follow repository architecture rather
than imposing a framework or microservice rewrite. Trace the changed route through
authentication, object/company scope, use case, database/queue and response.

## Requests and contracts

- Check method/path, authentication, per-object and per-property authorization,
  input bounds, response schema/status and backward compatibility. Browser-hidden
  controls are not server-side authorization.
- Exercise a representative valid request plus the meaningful invalid/unauthenticated,
  wrong-owner/tenant, missing-object, empty and boundary cases for the changed contract.
  Test both read and mutation ownership when affected; a status code alone does
  not show which records changed or which fields leaked.
- Determine actual null/zero/missing semantics and timezone/rounding requirements.
  Test independent expected values. Do not infer new thresholds or coercions.
- For writes, check idempotency and duplicate delivery, transaction boundaries,
  concurrent updates and lost replies after commit where the flow permits them.
  Distinguish a failed operation from an uncertain acknowledgement.
- External calls need bounded timeouts, cancellation where supported, trusted
  destinations/response validation and retries appropriate to operation semantics.
  Honouring Retry-After is not an excuse for unbounded queues or hidden latency.

## SQL, state and jobs

- Trace company/team/owner filters and identity/date-scoped caches at the actual
  query boundary; ensure shared helpers cannot broaden an authorized result set.
- Check bounded pagination, stable ordering, query counts/N+1 and lazy aggregates.
  A small fixture passing does not prove production load or maximum capacity.
- Inspect migrations against existing rows, uniqueness/indexes, constraints and
  deployment compatibility. Use the established backup/recovery process for requested
  live writes; do not run a migration merely to review it.
- Review background-job deduplication, lease/retry behavior, poison items, replay
  and observability only when jobs are changed. A request handler must not acquire
  expensive scheduling/report work without an intended budget.
- Logs, errors and exports must preserve useful diagnostics without credentials,
  restricted keys or unrelated users' private data.

## Evidence to retain

Identify exercised endpoint and identity/scope, relevant request class (redacted),
expected/actual response and state, test name/command and source. Inspect existing
test-client/API tooling before adding a runner. Do not write to production or seed
real accounts under the label of a test. If runtime access is unavailable, provide
a concrete code trace and mark the runtime contract unverified.
