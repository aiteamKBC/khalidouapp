# Representative synchronization correctness and load scenarios

## What does the current load test establish, and what does it miss?

### Takeaway
The current replay workload remains valuable, but it does not reproduce a mature device day or the production request mix. Preserve it and add an independently scheduled workload, a reconnect wave, and history-sensitive correctness checks.

### Cited Findings
- The inspected baseline uses `constant-vus`, 3 users for 12 seconds or 20 for 90 seconds, sequential heartbeat plus duplicate delivery, a 15-second HTTP timeout, and freshly created employees/devices without activity history. It does not call summary, tasks, projects, configuration, or screenshot endpoints. These are repository observations, not production measurements. — [tracking.js](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/e2e/load/tracking.js), [seed_load.py](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/e2e/seed/seed_load.py)
- A closed workload starts the next iteration only after the previous one finishes. It therefore reduces offered throughput when the server slows. An arrival-rate executor schedules independently of completion, making that mode useful for detecting coordinated omission. — [Grafana open and closed models](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/open-vs-closed/)
- Arrival-rate iterations can be dropped when no VU is available. `dropped_iterations` must be inspected and can be made a threshold; otherwise the intended load might never have reached the application. — [Grafana dropped iterations](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/dropped-iterations/)
- Request cost varies. Capacity inferred from request counts alone can misrepresent resource demand. — [Google SRE handling overload](https://sre.google/sre-book/handling-overload/)

### Inferences
- The parent's device-count observation suggests an initial steady rate near 67 / 10 = 6.7 heartbeat observations per second, plus periodic metadata reads and foreground events. This is a starting model, not an established peak rate.
- A six-second heartbeat deadline should be exercised because the real agent uses that per-attempt budget; a 15-second-only workload can pass requests that already time out in the installed client. Keep finite logical retries and preserve the same observation ID and timestamp on every attempt.
- Generate synthetic hot-day checkpoints at ten-second cadence and older task-linked days with idle boundaries. Vary both relevant history and unrelated-company rows. Do not copy employee payloads or seed millions of irrelevant rows as a substitute for realistic query shape.

### Gaps
- No measured production distribution of active devices, peak arrival rate, JSON payload sizes, per-device session counts, or per-task history was supplied to this researcher. The parent's aggregate observations are hypotheses for fixture sizing, not universal capacity targets.
- These notes do not claim any newly proposed workload has passed.

## Which correctness scenarios should gate a synchronization optimization?

### Takeaway
The acceptance oracle is conservation of accepted facts, ownership, and canonical paid-time results. Passing delivery checks alone is insufficient.

### Cited Findings
- The existing HTTP chaos tests exercise lost responses after commit, connection resets, desktop crash plus backend restart, and delayed/bandwidth-limited transport. Twelve concurrent duplicate heartbeats/events must create one ledger event. — [time-network.spec.ts](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/e2e/chaos/time-network.spec.ts), [duplicate-delivery.spec.ts](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/e2e/chaos/duplicate-delivery.spec.ts)
- Backend contracts already cover delayed history, immutable closed sessions, unauthorized-device replay, midnight continuation, stale/future counters, multiple idle episodes, paid pauses, overtime attribution, and timezone changes. — [test_session_tracking.py](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/backend/tests/test_session_tracking.py)
- HTTP admission contracts cover slow/partial media uploads, short bursts, bounded overload, permit release, and availability of health checks. — [test_agent_ingestion.py](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/backend/tests/test_agent_ingestion.py)
- A timeout leaves uncertainty about whether an operation happened. Caller-provided request identifiers let retries represent the same intent, while parameter mismatches and late requests need deliberate semantics. — [AWS idempotent APIs](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)
- Correlated retries and periodic work can create bursts; backoff alone can preserve synchronization, while jitter spreads attempts. — [AWS timeouts, retries, and jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)

### Inferences
The following is a prioritized engineering coverage matrix, not a claim of exhaustive testing:

| Priority | Scenario | Required independent result | Existing or proposed check |
|---|---|---|---|
| P0 | Accepted response lost, duplicate sent concurrently | Exactly one accepted fact; no added seconds | Existing real PostgreSQL HTTP duplicate/chaos contracts; rerun |
| P0 | Many devices reconnect together | Every initial observation completes within finite budget; no silent dropped work | New simultaneous per-device reconnect wave |
| P0 | Steady new observations during backlog replay | New work and retained work both make progress; oldest queue age recovers | New open-arrival mixed workload plus desktop delivery contracts |
| P0 | Large relevant hot-day history and payloads | Before/after canonical normal, idle, break and extra totals equal | New history fixture plus projection equivalence/budget contracts |
| P0 | Auth failure during replay or identity switch mid-await | Retain original owner's work; never deliver or erase it as another owner | Existing owned queue/heartbeat contracts; rerun |
| P0 | Crash after durable save / before acknowledgment | Disk evidence survives, replay creates one fact | Existing crash/outbox and idempotency contracts; rerun |
| P0 | Slow upload or disconnect during body reception | Tracking capacity remains available; all permits released | Existing admission contracts; rerun |
| P0 | Current or historical correction, including zero exclusion | Corrected result wins immediately; cache cannot restore excluded hours | Existing correction contracts plus explicit equivalence |
| P0 | Missing/null/legacy optional heartbeat JSON fields | Same trust/transition interpretation as original parser | Add payload projection compatibility cases |
| P1 | Midnight, DST gap/fold, timezone change, overnight session | Each accepted second assigned once to the employee/device date | Existing date/time contracts; rerun relevant cases |
| P1 | Multiple pauses and input/lock/sleep transitions during retries | Unattended seconds never become payable work | Existing state-machine and desktop contracts |
| P1 | Task switch or stop overtakes a failed earlier observation | Causal order preserved, old reply cannot revive session | Existing heartbeat/outbox ordering contracts |
| P1 | Expensive summary/tasks reads overlap ingestion | Heartbeat logical latency and offered rate stay within target | New mixed periodic metadata reads using six-second attempt deadline |
| P1 | 429, 503, timeout, reset, invalid payload | Recoverable records retained; permanent payload decisions explicit | Existing retry policy tests; add malformed Retry-After extremes if changed |
| P1 | Long outage then recovered database/network | Backlog drains, queue-age alert clears; no retry amplification | Bounded recovery phase and logical completion metrics |
| P2 | Longer soak, worker restart, memory pressure | No continuing queue/memory/permit growth | Larger scheduled performance profile; not a quick-suite substitute |

### Gaps
- A synthetic load generator cannot reproduce physical input hardware, Windows suspend/wake, real update installation, or every ISP/NAT failure. The native VM/manual checklist remains necessary.
- A test that only asserts HTTP 200/429 lacks a final business-state oracle. It must verify cumulative counters or accepted event identifiers, and stop with a failure when finite retries exhaust.

## What bounded improvements should be implemented now?

### Takeaway
Keep the existing small replay soak and add opt-in production-shaped steady/reconnect profiles. Label their fixture scale, deadlines, and measured results so passing a smaller run never implies validation at a larger scale.

### Cited Findings
- Grafana recommends separating workload definitions and retaining smoke/baseline checks before larger average, stress, spike, and soak tests. — [Grafana automated performance testing](https://grafana.com/docs/k6/latest/testing-guides/automated-performance-testing/), [Grafana API load testing](https://grafana.com/docs/k6/latest/testing-guides/api-load-testing/)
- The repository already restricts its test fixture to loopback PostgreSQL/API, uses a distinct device per VU, and records exact-source quality reports; real Windows time changes belong in a disposable VM. — [e2e README](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/e2e/README.md)

### Inferences
- Initial production-shaped defaults: 67 distinct devices, one relevant synthetic day with at most eight hours at ten-second cadence, a bounded number of prior task-linked days, configurable duration, and explicit six-second per-attempt deadline. Allow smaller smoke settings, but record the actual values in the fixture/report.
- Separate steady fixed-arrival observations from a synchronized per-device reconnect wave. Do not share mutable session IDs across VUs. Use a deterministic device assignment and a separately scoped reconnect device pool to avoid accidental task/session ownership collisions.
- Mix summary/tasks/config/projects and event requests at explicit bounded cadences; give slow media a separate correctness scenario. Do not send real screenshots or increase production load to test the fix.
- Track logical completion, replay idempotency, 429 rate, retry count, deadline-exceeded count, and `dropped_iterations`. Set `dropped_iterations == 0`; retain finite request attempts and use a finite graceful-stop window so incomplete work is visible.
- Add deterministic structural/query-budget regression checks for the optimization itself. The performance result alone is noisy; a payload/row/query budget can identify the exact expensive operation returning without inventing a production SLA.
- Report ordinary completion versus backpressure recovery separately. Sustained nonzero 429s can be tolerated during a deliberate spike only if every observation is eventually accepted within the stated budget and live work remains bounded.

### Gaps
- This plan cannot promise zero future failures or coverage of all combinations. It can establish reproducible tested scenarios, finite recovery behavior, unchanged business outputs, and explicit untested limits.
