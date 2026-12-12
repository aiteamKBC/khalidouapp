# Safe timekeeping projection performance

## Which architecture change is justified now?

### Takeaway
Keep the existing transactional canonical calculation and reduce redundant work first. A durable incremental projection can be a later improvement, but introducing it now needs an explicit freshness/invalidation contract and broad policy equivalence tests.

### Cited Findings
- CQRS can separate read/write models within one database. Separate stores add synchronization and eventual-consistency concerns; long-history view generation can itself be expensive, and periodic snapshots can reduce replay cost. — [Microsoft Azure CQRS](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs)
- Fowler recommends deciding by bounded context and cautions that broad CQRS can add substantial complexity and risk. — [Martin Fowler CQRS](https://martinfowler.com/bliki/CQRS.html)
- The heartbeat currently updates the accepted activity event, flushes it, and calls `sync_session_time_buckets` before committing. That function reconstructs the canonical workday, classifies normal/extra time, and reconciles overtime records. The response exposes those stored buckets immediately. — [session_tracking.py](../../backend/app/services/session_tracking.py) (functions `record_heartbeat`, `sync_session_time_buckets`, `workday_state_payload`)
- Attendance uses recorded/approved overtime, and payroll approvals can set approved seconds from the stored recorded amount. Deferral therefore has observable downstream semantics. — [attendance.py](../../backend/app/services/attendance.py), [payroll.py](../../backend/app/api/v1/payroll.py)

### Inferences
- Removing `sync_session_time_buckets` from heartbeat without updating all consumers would change the freshness of session totals and overtime approval, even if accepted facts remain intact. This is unsuitable as an isolated urgent fix.
- An incremental checkpoint would need, at minimum, company/employee/device/day ownership, the latest accepted fact revision, policy/correction revision, trusted-counter-policy revision, and a dirty-from boundary. Delayed facts can alter adjacent gaps; flexible cutoff can shift later classifications. A full canonical rebuild remains necessary on invalidation.
- Best current choice: equivalent SQL/transfer optimization, batching, explicit same-request reuse, and better client demand control. Preserve existing lock order, transaction boundaries, canonical assembler, and acceptance semantics.

### Gaps
- No performance improvement percentage is established by these architecture sources. Benchmark the actual final implementation; none of the cited patterns proves this deployment's capacity.
- This research did not inspect private runtime data or perform live writes.

## Which bounded changes are practical in this code?

### Takeaway
Shrink the rows and repeated queries while passing the same typed inputs into the same assembler. Prefer explicit scoped prefetch arguments over a broad implicit cache.

### Cited Findings
- SQLAlchemy recommends profiling execution, transfer/fetching, datatype conversion, and ORM population separately. Individual-column queries avoid unnecessary entity population; network transfer and datatype processing can remain expensive even when SQL execution is quick. — [SQLAlchemy performance](https://docs.sqlalchemy.org/en/20/faq/performance.html)
- Column loading options can omit large unneeded values. Accessing deferred values can produce additional SQL, so a reduction must cover actual access patterns rather than hide an N+1 query. — [SQLAlchemy column loading](https://docs.sqlalchemy.org/en/20/orm/queryguide/columns.html)
- PostgreSQL JSON extraction using `->` returns JSON, while `->>` returns text. Missing/mismatched paths produce SQL NULL. Preserving types matters when code distinguishes booleans, numbers, strings, and absent evidence. — [PostgreSQL 15 JSON functions](https://www.postgresql.org/docs/15/functions-json.html)
- The ORM session identity map is not general query-result caching; selecting the same filter again can still emit SQL. — [SQLAlchemy Session basics](https://docs.sqlalchemy.org/en/20/orm/session_basics.html)
- Both timeline readers select full `ActivityEvent.payload` for every heartbeat. Consumers in this module read counter, state, version, restart, and input-presence evidence, but not `sync_health`. — [activity_timeline.py](../../backend/app/services/activity_timeline.py) (functions `_offline_gaps`, `_timeline_transitions`, `_display_counter_snapshot`, `build_workday_timeline`, `build_workday_timelines`)

### Inferences
1. **Batch overtime lookups.** `sync_session_time_buckets` selects `OvertimeRecord` once per day session and reads the employee overtime flag repeatedly for extra sessions. Load scoped records once and the employee flag once; maintain the existing create/update/approval-clamping rules. This reduces query count without adopting staleness.
2. **Project heartbeat payloads at the database boundary.** The current consumers require `active_seconds`, `idle_seconds`, `status`, `agent_version`, `observation_run_id`, `observed_idle_seconds`, `state_snapshot`, and `input_integrity`. The nested input consumer needs `sensor_available`, `sensor`, `real_mouse_events`, `real_keyboard_events`; keeping the whole nested object is safer initially. Preserve JSON types and full snapshot validity checks. Keep non-object/null handling equivalent, and do not mutate the persisted source payload or mapped ORM instance.
3. **Consolidate same-request calculations.** `agent_period_summary` computes employee attendance, device attendance, then period rows with overlapping current-day work. Use one `calculation_now`; reuse only when company/employee/device/date/timezone and policy inputs match. Explicitly scoped prefetch DTOs are easier to audit than global caches. Employee-wide and device-specific results are not interchangeable.
4. **Reduce task-history demand.** `employee_task_time_totals` revisits historical idle days whenever tasks refresh. Split task metadata from time metrics, or bound when the desktop refreshes historical metrics. Never silently replace schedule-scoped idle with raw session idle.
5. **Avoid a global TTL-only cache.** It could hide a correction, zero exclusion, revoked scope, or policy edit. Request-local caches still need invalidation if the same Session accepts writes before a later read, because a flush may change the relevant evidence.

### Gaps
- JSON projection needs actual PostgreSQL contract tests and SQLite behavior tests; the databases' JSON extraction/driver result behavior is not identical by assumption.
- Benefits of task-demand changes depend on real request frequency and historical cardinality. Measure separately rather than attributing all congestion to one path.

## What adversarial scenarios establish equivalence?

### Takeaway
Use the old canonical calculation as one comparison oracle, plus manually specified expected seconds for sensitive cases. Functional equality, bounded query cost, and actual HTTP acceptance under concurrent demand are separate checks.

### Cited Findings
- Existing canonical timeline logic rejects unsupported-version counter proof across gaps, separates observation runs, verifies typed state snapshots, and requires physical input for certain legacy power returns. — [activity_timeline.py](../../backend/app/services/activity_timeline.py)
- Existing schedule-scoped task aggregation intentionally reconstructs idle history, including overnight sessions, and batches evidence by calendar month. — [task_time.py](../../backend/app/services/task_time.py)
- Existing project architecture requires correction precedence, real zero preservation, device/date scope, and independent expected tracking results. — [application-architecture.md](../../docs/application-architecture.md), [AGENTS.md](../../AGENTS.md)

### Inferences
- **Typed payload matrix:** missing and JSON-null counters; bool versus integer versus numeric string; complete and partial state snapshots; wrong session ID; unsupported schema version; null/non-dict `input_integrity`; unavailable sensor; injected-only versus real input; very large irrelevant diagnostics. Assert the same timeline, counters, and evidence issues before/after projection.
- **Causal evidence:** duplicate delivery, delayed earlier checkpoint, same-timestamp event and heartbeat, out-of-order history, crash/restart with same/different observation run, counter reset, unsupported-to-supported version transition, stale gap, and network-only outage with continuously observed local work.
- **Timekeeping:** fixed and flexible schedules, paid and deliberately unpaid breaks, saved-break credit, target cutoff during a break, before/after-shift activity, midnight and DST, weekly-off work and approved recovery, manual pause plus lock/sleep, and task switch with multiple sessions.
- **Corrections and ownership:** zero-work exclusion, corrected arrival/departure, policy edited retrospectively, another device's simultaneous session, another company with similar dates, and corrected historical task idle. Test two different identities in the same process.
- **Overtime batching:** no record, existing pending/approved/rejected record, extra time shrinking to zero, approval clamping, several sessions, mixed sessions with/without extra, and same employee scope. Assert number of SELECTs is constant as day-session count grows.
- **Reuse:** same scope and timestamp can reuse; changing device, date, timezone, company, employee, correction, or flushed evidence cannot. Mutating a returned UI timeline must not contaminate another consumer.
- **Performance:** a full synthetic workday with thousands of realistic heartbeat payloads, months of task idle history, 60-80 concurrent devices, simultaneous one-minute refresh, screenshot uploads, reconnect backlog, mixed old/new client versions, slow database, pool saturation, and sustained overload followed by recovery. Track receipt latency, busy rate, query count, payload bytes, eventual outbox drain, and fact/counter conservation independently.

### Gaps
- No finite scenario set guarantees absence of all future defects. A release claim must state measured workload, source revision, test outcomes, and remaining hardware/production limits.
