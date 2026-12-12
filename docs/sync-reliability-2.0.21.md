# Sync reliability 2.0.21

The stabilization keeps recording facts and canonical payable-time calculations
in their existing transaction/use cases. It reduces repeated reads and prevents
direct delivery from racing the durable outbox. No tracking thresholds, approved
absence rules, raw ledger payloads or database schema are replaced.

## Display recovery

The expensive summary/tasks routes can return `AGENT_READ_BUSY` while recording
continues. Previously the desktop retained its prior display and waited for the
next minute-scale refresh. These exact GET routes now receive at most two extra
attempts, using the existing Retry-After parser and jitter. A delay over 30 seconds
falls back to scheduled refresh rather than holding the current refresh promise.

The original owner and bearer credential must still match before and after the
wait. Changing either cancels that old retry; existing UI generation guards
also reject superseded enrollment responses. No mutation,
authentication failure, generic 429 or ingestion-busy response gains this display
retry path. It does not start the recording outbox's cooldown. Existing coalescing
and in-flight refresh guards bound concurrent work. Ten policy/actual-interceptor
checks cover budgets, aliases, scope changes and combined transport/read failures.

## Production capacity

The inspected host has four usable CPU cores. Its prior service ran two workers,
each with pool5+1, six synchronous tokens and four ingestion permits. The release
uses four workers with the same small per-worker pools and admission limits.
That raises the live aggregate connection ceiling from12 to24, matching the
repository's prior nominal budget of two workers with pool10+2. Aggregate thread
tokens remain within that same nominal24-token budget. Each worker permits two
expensive agent reads separately from its four ingestion permits.

The capacity drop-in explicitly replaces the old two-worker ExecStart, and leaves
WEB_CONCURRENCY configurable through systemd's environment. The candidate unit
passed `systemd-analyze verify` without starting a production process. Deployment
must verify the effective command/environment after restart; file contents alone
are not evidence of active capacity. Preserve a private copy of the prior unit,
drop-ins, source commit and runtime target for recovery.

## Workload evidence

The independent-transport67-device workload from the investigation remains a
failed result under its original scope. A separate source-wired desktop workload
uses the real heartbeat coalescer, shared cooldown, SQLite outbox ordering,
foreground reservation, API retry interceptor and retained-history functions.
It runs real HTTP against isolated PostgreSQL, not native sensors or full Electron
windows. Synthetic counters, metadata display application and hardware remain
explicit coverage limits.

The final recorded67-client run used120 seconds of planned observations with
eight hours of current-day history and one prior task-linked day. It executed
all804 timer captures and134 foreground captures, and persisted1005 unique facts
including67 reconnect checkpoints. PostgreSQL verification found zero missing
facts, scope/payload mismatches or cumulative-counter shortfalls, including an
independent last-scheduled-capture counter floor. All67 clients obtained a
successful summary, configuration, tasks and projects refresh. Both pending and
ignored queues emptied; recovery after generation stopped took about1.1 seconds.

The locked-dependency release rerun used Axios1.21.1 from npm ci.
Capture-to-persistence p95 was3641.550ms and p99 was8122.851ms. Generator timer-lag
p95 was17.239ms. Two raw socket resets were recovered by the real transport
interceptor; raw failures are not suppressed or confused with missing facts.
The synthetic company/database was reused after earlier API calls, so historical
attendance read models could be warm. API process caches were cold at restart,
and its launcher was held independently for the successful measurement.

Prior failures remain in ignored test evidence: an incomplete helper wiring,
an invalid recovery driver, an unreferenced retry-timer harness exit, a local API process exit, and trials where display
refresh coverage failed despite complete recording delivery. They are not passes.
These results establish this measured fixture, not a maximum fleet size or a
full-day soak. The standard all-suite report must separately match final source.

## Publication and recovery

Use the existing signed installer builder and deployment script. Keep the same
publisher/trust chain and per-user update behavior. Publish backend before the
desktop feed. The existing procedure creates a private database/config backup,
stages dashboard output, checks service/schema health and records a private audit.
Startup retains the existing30-day screenshot cleanup policy.

The installer builder checks the production dependency closure and declared entry
points inside the actual app.asar before copying publication artifacts. A drifted
node_modules junction produced an incomplete signed package; the new guard rejected
its16 missing dependencies/entries. Release dependencies must come from the lockfile
in a real local directory. The signed rebuild must pass the same archive check.

Before publication, retain the prior service configuration and installer/feed.
For rollback, restore the prior source/runtime and capacity drop-in, daemon-reload,
restart and verify health before restoring the previous public update artifacts.
Never roll back an installed device by deleting its local database. Check installed
versions and queue health from actual device evidence; feed availability alone
does not establish installation.
