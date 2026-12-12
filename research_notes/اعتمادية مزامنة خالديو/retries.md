# HTTP overload and durable retry control

## Which approaches reduce overload without losing tracking evidence?

### Takeaway
Keep bounded admission and durable owned queues. Reduce the work performed by each accepted request, and make every ingestion sender observe the same cooldown; capacity increases alone can move the bottleneck into threads or database connections.

### Cited Findings
- Overload protection should reject excess work early while preserving useful throughput; test beyond the point of saturation and distinguish successful latency from fast rejection latency. Changing connection limits alone is insufficient as workloads change. — [AWS load shedding](https://aws.amazon.com/builders-library/using-load-shedding-to-avoid-overload/)
- Capacity measured only in request counts hides differences in request cost; CPU and other constrained resources also matter. Fairness should protect other clients from a disproportionately expensive client. — [Google SRE handling overload](https://sre.google/sre-book/handling-overload/)
- Synchronous endpoints, synchronous dependencies, uploads and file responses share AnyIO thread capacity; increasing its size costs memory and can affect performance. — [Starlette thread pool](https://starlette.dev/threadpool/)
- Current source restricts ingestion globally per worker and binary uploads to a subset of those permits, with bounded waiters and 250 ms waiting. — [Khaliduo admission source](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/backend/app/services/agent_ingestion.py)

### Inferences
- Preserve the current admission safety boundary while improving expensive heartbeat/read paths. An arbitrary larger semaphore is not a verified capacity fix.
- Per-owner fairness is a possible later safeguard, but pre-authentication token-derived ownership must not be trusted; avoid adding an unbounded attacker-controlled identity map.
- A small background-read budget may protect tracking from summaries/tasks, provided DB/thread admission is coherent and measured.

### Gaps
- No external source can determine this deployment's safe concurrency number; that requires representative data and measured service/DB saturation.

## What is the safest retry policy for this application?

### Takeaway
Use one durable delivery owner for a given queued event. Honor Retry-After across all ingestion paths and retain exact event identities, payloads and ordering while delaying retries; do not delete evidence when retry budgets are exhausted.

### Cited Findings
- Retries can amplify load, and a timeout does not prove side effects did not occur. Amazon recommends idempotency, bounded retry work, capped backoff and jitter; it also spreads periodic work to prevent synchronized bursts. — [Amazon Builders Library](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
- Google recommends retry budgets and avoiding multiplicative retries at multiple stack layers; randomizing retry windows reduces synchronized retry waves. — [Google SRE cascading failures](https://sre.google/sre-book/addressing-cascading-failures/)
- Full jitter substantially improves contention behavior compared with deterministic exponential backoff in the article's simulation; tradeoffs between full and decorrelated jitter depend on whether minimizing work or completion time matters more. — [AWS backoff simulation](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
- Retry-After supports an HTTP date or a nonnegative integer number of seconds; 503 may include it for temporary unavailability. — [HTTP semantics RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3)
- 429 may include Retry-After and its response should explain the limiting condition. It must not be cached. — [RFC 6585 section 4](https://www.rfc-editor.org/rfc/rfc6585.html#section-4)
- Current direct state and foreground senders enqueue before sending, but also issue their own request while the immediate queue listener may replay the same row. Unlike heartbeat and screenshot paths, these direct senders do not check shared backpressure. — [Khaliduo desktop main](https://github.com/aiteamKBC/khalidouapp/blob/d7cee6523d89ac90cfa33be0e42bab642c7b4cf0/frontend/desktop-agent/electron/main.ts)

### Inferences
- The highest-confidence focused client correction is closing direct-state/foreground bypasses and preventing dual delivery of the same event, preserving existing server idempotency as a crash-recovery guarantee.
- Prefer a single queue sender or an explicit owner-scoped in-flight reservation shared by the direct and queued paths. Do not merely hide queue health warnings.
- Retain the existing short first busy delay so a single 429 does not incur the existing long historical transport backoff. Adaptive longer cooldown after repeated busy responses may help persistent overload, but requires success-based reset and fleet simulation; never replace the server minimum with a smaller random delay.
- A valid 503 Retry-After can use the same cooldown. Plain 500/network failures should remain durable and follow bounded retries; no new automatic replay of non-idempotent POSTs.
- A circuit breaker adds states and recovery risks here; a shared cooldown plus bounded senders is simpler given the existing durable outbox.

### Gaps
- Exact optimal caps and adaptive thresholds cannot be inferred from general guidance. No claim that client backoff alone removes server processing cost.

## Which scenarios must prove correctness and recovery?

### Takeaway
Verify conservation of persisted evidence, one delivery owner per event and ordered terminal actions as well as throughput. Successful average latency alone does not prove safe recovery.

### Cited Findings
- Overload tests should measure useful completions and client-observed behavior beyond saturation, including dependency overload rather than only an isolated service. — [AWS load shedding](https://aws.amazon.com/builders-library/using-load-shedding-to-avoid-overload/)
- Deadline choice must account for internet latency; overly short timeouts can cause extra retries and worsen an availability problem. — [Amazon Builders Library](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
- Different retry layers can multiply attempts; failure injection should exercise that complete request chain. — [Google SRE cascading failures](https://sre.google/sre-book/addressing-cascading-failures/)

### Inferences
Regression scenarios to implement or retain:
1. A busy heartbeat starts cooldown, then state and foreground events persist exact IDs/timestamps/owners with zero extra HTTP attempts until cooldown expires.
2. A busy state or foreground request starts the shared cooldown, retaining the row for ordered replay.
3. The immediate queue listener runs while a direct event is awaiting HTTP: only one sender owns that row, and following events cannot overtake it.
4. A direct request commits but its response is lost: the retained retry uses the same event ID and creates one server event.
5. End/Stop/Quit/update waits cannot overtake a predecessor that is in flight, failed or still in cooldown.
6. Logout/account switch during an await cannot relabel or delete another owner's row, apply stale session state, or replay an old timer under a new scope.
7. Restart during cooldown preserves queue evidence; a stale in-memory reservation must not survive a new process.
8. Retry-After seconds, dates, malformed/negative/huge values, clock jumps and stale timers remain bounded and honor valid server minimums.
9. Slow binary uploads, disconnect/cancellation and handler exceptions release permits and do not consume all tracking slots.
10. Representative concurrent clients with historical evidence and read polling sustain recovery after an outage, without endless retries or starvation. Report 429 rate, successful latency separately, recovery latency, queue age, duplicate attempts, DB/thread saturation and evidence conservation.

### Gaps
- These notes describe required verification, not passed checks. The main investigation owns actual server workload measurements, backend optimization and integrated results.
