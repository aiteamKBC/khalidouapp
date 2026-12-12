# Khaliduo clean architecture in a modular monolith

Keep one deployable backend and one web application. The current workload fits
a modular monolith: shared transactions remain local, and features can acquire
clear boundaries without a framework or microservice migration.

The architectural choice is **Clean Architecture within a modular monolith**.
Business rules point inward; HTTP, SQL, background execution and React are
replaceable outer adapters. A folder named `services` alone does not establish
that boundary. The dependency checks below enforce the implemented boundaries.

```mermaid
flowchart LR
  View[React feature components] --> Query[Feature query and action adapters]
  Query --> Client[HTTP API adapters]
  Query --> Model[Pure feature models and shared contracts]
  Client --> Model
  HTTP[FastAPI routes] --> Service[Application services and SQL read adapters]
  Service --> Core[Pure timekeeping domain]
  Service --> Ports[Application runtime ports]
  Service --> DB[SQLAlchemy persistence models]
```

`backend/app/domain/timekeeping` owns the reporting calendar, employee-local day
bounds and paid-rest projection rules. It imports only the permitted pure
standard-library modules. It cannot import FastAPI, SQLAlchemy, settings,
services or persistence models. Paid-rest calculations consume a small
`PaidRestAttendance` protocol rather than an ORM class. Existing maintenance
tools keep their old imports through two compatibility re-exports; active
application callers import the domain directly.

`backend/app/application/ports/runtime.py` defines the scheduling and client
metadata capabilities consumed by existing email, audit and rate-limit adapters.
They no longer import FastAPI. Route handlers supply compatible objects;
callbacks, transaction ordering and transport behavior stay unchanged.

SQL-heavy reads remain explicitly outer read adapters in `app/services`, rather
than adding one forwarding repository per ORM call. These legacy services are
not claimed to be a fully framework-free application layer. Additional business
rules move into the domain as their use cases are reviewed.

The web's pure `features/*/model` modules and shared `types` cannot depend,
including transitively, on HTTP, React, query hooks or UI components. API
adapters cannot import presentation, even for types. Query adapters cannot
import their views. All `features/*/components` consume query/action adapters
instead of importing the API or TanStack Query at runtime. Status contracts
live under `types/status.ts`; the badge imports them, not the other way around.
The day ribbon and read-only task inspection follow this separation too.

Run `backend/.venv/Scripts/python.exe scripts/check_architecture.py` from the
repository root, or `npm --prefix frontend/admin-dashboard run check:architecture`
for just the web. The full/unit suite and GitHub CI run these checks, and the
deployment gate requires the `architecture` stage. Negative fixture tests prove
that outward imports, type-only UI ownership, dynamic import bypasses and direct
model network reads are rejected. These checks enforce dependency direction;
they are not an authorization or sandbox mechanism.

## Backend

HTTP routers handle authentication, capability/scope checks, input validation
and response envelopes. Reusable reads belong in services rather than another
router. New examples are `employee_workspace`, `employee_queries`,
`project_queries`, `timesheets`, and `team_scope`. SQLAlchemy remains the data
access layer; do not add repository wrappers that only forward ORM methods.

Keep tracking facts, schedule policy and projections separate. Attendance and
timeline services own time arithmetic, including paid 30+15 minute breaks and
the 15 minute paid lateness allowance. A UI clock must never create work, and
missing evidence must never be relabelled idle. Closed tracking facts stay
immutable. Overnight sessions must be split using actual employee-local day
boundaries, including daylight-saving transitions.

Project summaries select only visible project IDs, authorize those IDs on the
server, and return small scalar read models. They reuse canonical task-time
calculations. Administrative employee task previews filter participation before
their five-item limit. Names still require People access.

Task-time reads batch historical evidence by calendar month through the same
canonical timeline assembler and resolve historical schedules once per range.
Avoid querying each employee-day separately; keep the batch window bounded.
Selected-task drawers request just that task's metrics. Project summaries and
web boards omit hidden system defaults before loading time evidence.

Task files share one staging service. Preserve their display names in the
database and use opaque storage names so long Arabic/Latin filenames work on
Windows and Linux. Validate the size before writing. Clean up a known failure
before commit, but retain bytes after an uncertain commit acknowledgement.
Private media writes synchronize file contents before success; POSIX directory
entries are synchronized after the atomic screenshot replacement. A failed
write must not tell the client it can discard its queued source.

Creation status codes belong to HTTP route declarations. Response envelope
helpers stay independent of transport status, preventing an error response
after a successful database commit.

## Web

Routes own navigation and small view state. Feature directories own API
adapters, query hooks, pure models and focused UI components. Existing shared
controls stay shared. Move a feature when changing it; avoid moving unrelated
files just to match a folder diagram.

TanStack Query is the sole server-data cache. Use scoped keys, cancellation
signals and tab/drawer `enabled` conditions. Same-key refreshes retain their own
cache. Changed identities, employees or dates must not display the previous
result as current. Render pending/error states instead of misleading zeroes.
Lazy-load heavy views and mount drawers when needed.

Project entry reads summaries, then fetches task details for task views.
Task boards consume all pages using stable IDs; failures/cancellation cannot
publish a successful partial collection. Summaries round only after aggregating
seconds, preserving work across short tasks.

Project route parents render their detail outlet instead of mounting the board
for a child URL. Project detail opens its summary first; tasks, employee names,
member metrics and editable team choices load only when that view needs them.
View-only project accounts can inspect without People-directory access. Summary
failures retain an unavailable state and offer retry rather than displaying zero.

Administrative employee period cards use their authoritative timesheet ranges.
Never select the larger raw/live counter or borrow a different period's total.
Real zeroes remain zero; pending/failed reads remain unavailable with retry.
Sum original seconds across dates before formatting, including the 26th–25th
reporting boundary. Refresh visible current-period totals without background polling.

Task metric adapters also preserve seconds. Share the scoped aggregation helper
across task, project and team views; round once when formatting their result.
Time shared by assigned tasks is labelled as task time, distinct from an
employee's authoritative attendance totals.

Timesheet page reads live in their feature query hook. A date, team or view
change clears the previous projection until the selected key resolves. Failed
totals remain unavailable, and exports wait for a successful completed read.
Aggregate raw seconds across employees before formatting; preserve fractional
minutes in CSV output. Activity bars use measured category seconds, so an empty
row cannot acquire an invented full-width untracked gap.

Report row reads live in `report_queries`. The web asks for summary and employee
rows together via the opt-in combined response, avoiding duplicate historical
aggregation and partially loaded charts. Other API consumers keep the original
response shape. Report cards preserve seconds; charts retain fractional hours
and CSV includes exact tracked seconds. Export controls require export access.
Employee filter choices use a small paginated report-scoped endpoint, with the
same authorized employee IDs and only IDs/names, instead of reading the People
directory or rebuilding time evidence for a dropdown.

The personal full-day ribbon uses existing timeline evidence and is controlled
by `EMPLOYEE_DAY_RIBBON_ENABLED`, default off. It introduces no camera/video
capture. Its server bounds and observation timestamp are authoritative.

## Delivery and remaining scope

### Desktop durable outbox

`syncIdentity` captures a non-secret company/employee/device owner and keeps the
request credential in memory. SQLite queues and local sessions persist the full
owner key; delivery filters that owner before applying its limit and ordering.
Every screenshot request uses the captured credential, with generation checks
after each await. The server also validates an optional capture-owner contract.
Changing accounts cannot relabel or purge another owner's pending evidence.

`durableFile` loops over partial writes, verifies length, flushes, then publishes
the file atomically. A failed write leaves the last accepted DB intact and marks
persistence unhealthy. `screenshotOutbox` saves a durable owner/metadata manifest
and JPEG before HTTP, so startup can rebuild a lost queue insertion. Terminal
cleanup removes both owned files only after a successful upload acknowledgement
or an explicit permanent payload/policy rejection. Temporarily unreadable files
remain retryable. Uncommitted legacy DB snapshots are retained for recovery.

Legacy queues lacking an owner are never adopted from the current login. A
bounded, rotating ownership-proof query uses authenticated server references,
then binds only records proved to belong to that employee/device/company. Purely
offline or never-initiated sessionless legacy records may lack enough proof;
they remain retained for review, without blocking newly owner-bound delivery.
Recording health separates current work from retained earlier records and sends
only validated storage/queue counts as heartbeat diagnostics. These counts do
not participate in time credit. AC, battery and unknown legacy power metadata
share the same capture policy; pause/lock/sleep and privacy controls stay separate.

Live heartbeat delivery has one active request and one latest waiting callback
per enrollment generation, owner and session. Waiting callbacks recheck that
scope before observing the current counters; changing tasks or accounts cannot
send an older callback for a newer session. Each caller waits for its own batch,
so continued timer ticks cannot indefinitely extend an update's final checkpoint.
During server `Retry-After`, observed checkpoints enter the existing durable
owned outbox instead of bypassing the shared backpressure timer. This bounds
network concurrency without changing accrual, input classification or approval.

Direct state/foreground delivery reserves its owner-bound message before the
durable enqueue. The queue excludes that whole causal chain before applying
its batch limit, allowing unrelated sessions to advance. Every direct sender
honors the shared retry deadline and retires evidence only for its captured
identity after acknowledgement.

Server admission keeps the existing total ingestion limit and reserves most of
it for time checkpoints/events. Binary screenshot uploads, including multipart
body reception, can occupy at most one quarter (minimum one) of those same slots.
Small screenshot initiation/completion requests retain the normal total budget.
A full server accepts at most one capacity-sized group of waiters for 250 ms;
continued overload retains the existing 429/Retry-After contract. Neither media
nor waiting requests can enlarge the database/thread budget. Health and read
routes do not wait for an ingestion permit.

The expensive agent summary and task-list GETs (including their legacy today
summary and recent-task aliases) have a separate bounded budget
of `max(1, API_THREAD_POOL_SIZE - AGENT_INGESTION_CONCURRENCY)` per worker, with
at most that many waiters for 250 ms. Overflow returns `AGENT_READ_BUSY` and
`Retry-After: 2` before dependencies execute. These display reads cannot occupy
all synchronous workers ahead of recording facts. Cheap config/project reads,
health and administrative routes keep their existing behavior. A busy display
refresh retains its previous successful value; it never substitutes zero or
starts the recording outbox's cooldown.

Exact busy display GETs have at most two scoped desktop retries with Retry-After
and jitter. The original owner and credential must remain current on both sides
of the wait. Mutations, auth errors and generic/ingestion 429s retain their prior
behavior. Refresh coalescing/in-flight guards remain active during the wait.
Production partitions the nominal24 database connections/thread tokens over four
workers (pool5+1, thread6, ingestion4, expensive reads2 per worker), using the four
host CPU cores without changing the canonical time-calculation contract.

Timeline reads project only consumed heartbeat JSON fields; PostgreSQL expands
the JSON record once and preserves its JSON value types. Full diagnostic frames
remain in the ledger. Version comparisons are memoized only within a single
timeline build, with the trust floor in the key. Overtime reads are batched over
owned day sessions. Summary reads may reuse an exact company/employee/device/
date/timezone/observation result within the same use case; current or supplied
correction evidence always forces canonical recalculation. No shared attendance
cache or asynchronous pay projection is introduced by these optimizations.

Task reads may retain only numeric idle totals for closed historical days in a
bounded per-engine/company/employee/task-scope cache. Every lookup verifies the
current scoped ledger and policy revision, including overlapping other-task/
device sessions and audited administrative mutations; publication checks it
again after canonical calculation. Eligibility bounds the complete fingerprint
window to at most 366 consecutive employee-local calendar days, including gaps
between requested days. Wider sparse history retains the canonical monthly
batches without a broad revision-window read. Open/current days and dirty
Sessions always use the canonical path. Database failures cannot serve an
unverified entry.
The cache relies on the existing immutable event/audit contract: arbitrary
unaudited in-place ledger rewrites require explicit invalidation, not a TTL
claim of correctness. Attendance/pay results are never stored in this cache.

Timesheets honor approved absence exclusions even without changed arrival or
departure, including zero-work corrections. Batched overnight reconstruction
preserves the selected device's scope instead of substituting employee totals.

Use the exact-source all-suite gate, company/team/identity regression tests,
PostgreSQL HTTP contracts, real browser workflows and authenticated load checks.
Undefined backend names (Ruff F821) and strict frontend type checks are required
checks before the scenario suites. Project reads and edits have separate server
capability dependencies; view-only accounts receive an inspection UI with file
downloads, without editing controls. The settings route follows the same view
and management distinction.
Measure cold page request counts on the isolated stack; development latency is
not a production SLA. Deploy backend before the web bundle, with an independent
recovery copy and verified restore procedure.

Before publishing a web build, retain the two previous generations of immutable
hashed public assets. An already-open tab can then load an unvisited route after
deployment. Preserve dependencies as well as the route module, never replace new
assets on a filename conflict, and keep each generation's original inventory so
retention remains bounded. HTML, server code and private configuration are not
copied into the public asset set.
Retention runs in the Nitro environment's build-start hook, after client files
exist and before the compiled static asset registry is generated. Copying files
after the build is insufficient. The release gate compiles and starts the actual
Node output and requests both a retained route module and its retained dependency.

Payroll policy changes and SaaS tenancy/billing are outside this internal-company
stabilization. Existing modules migrate incrementally as their behavior is
reviewed; this document does not claim every legacy file has been refactored.

References: [React lazy](https://react.dev/reference/react/lazy),
[TanStack Query dependent reads](https://tanstack.com/query/latest/docs/framework/react/guides/dependent-queries),
[FastAPI application structure](https://fastapi.tiangolo.com/tutorial/bigger-applications/),
[SQLAlchemy relationship loading](https://docs.sqlalchemy.org/en/20/orm/queryguide/relationships.html).
[Ruff undefined-name checks](https://docs.astral.sh/ruff/rules/undefined-name/).
[TanStack nested routes](https://tanstack.com/router/latest/docs/routing/routing-concepts).
