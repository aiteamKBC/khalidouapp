# Khaliduo end-to-end tests

Automated tests run the **backend, website and Electron desktop app together**, against throwaway local PostgreSQL. Every configured URL is checked by `assertIsolated()` before a process starts. Test accounts, profiles and tokens are separate from the installed app and production employees.

## Prerequisites

- Windows: portable PostgreSQL is downloaded by `backend/.venv/Scripts/python e2e/tools/setup.py` (no installer, service or Docker required). Linux: Docker Compose provides the database.
- `backend/.venv` set up (the normal backend dev setup)
- `npm install` done in `frontend/admin-dashboard` and `frontend/desktop-agent`
- In `e2e/`: `npm install` and `npx playwright install chromium`
- A built desktop app: `npm run build:desktop` (rebuild after changing desktop code)

Install backend test dependencies with `backend/.venv/Scripts/python -m pip install -r backend/requirements-test.txt`.
The setup script downloads pinned PostgreSQL, Toxiproxy and k6 binaries from the
upstream projects, checks their SHA256, and stores them under ignored `.tools/`.
Repeated setup preserves identical running binaries. It never installs a system service.
Windows process cleanup checks the recorded PID plus its immutable creation time,
so recycled PIDs cannot stop another app. Bounded native process/port checks avoid
WMI stalls; failed cleanup retains its manifest and fails the quality report.

## Unified quality gate

From the repository root:

```powershell
./scripts/test-khaliduo.ps1 -Suite all -Profile quick -InstallTools
./scripts/test-khaliduo.ps1 -Suite all -Profile nightly -Seed 20261127
./scripts/test-khaliduo.ps1 -Suite unit -Seed 20261127
./scripts/test-khaliduo.ps1 -Suite integration -Profile nightly
./scripts/test-khaliduo.ps1 -Suite load
```

On Linux the unit suite is `backend/.venv/bin/python scripts/test_khaliduo.py --suite unit`.
The Electron integration/native workflows target Windows.
For simultaneous checkouts, set `KHALIDUO_E2E_PORT_OFFSET=1000` (integer 0–5000)
before running the same commands. All fixture ports move together, Python/k6
guards still require the exact loopback synthetic database/API, and Docker
projects are scoped to checkout and port. Cleanup refuses helpers from nested
worktrees. Do not stop another checkout's PostgreSQL to free the default port.
Quick runs include desktop smoke/edge cases, network chaos and the scoped HR-entry/employee-HCI
browser contracts. Nightly integration also includes the remaining web permission/workflow
tests and the complete employee workday. The PostgreSQL stage includes HCI migration
preservation, access/profile/content contracts and real concurrent row-lock cases.
Admin HCI UI scenarios are deferred under `e2e/deferred-hci/`; their release
contracts explicitly report `deferred`, never passed. HR entry/recovery and employee
delivery remain required. See [HR-only administration](../docs/hr-only-admin.md).
The 2.0.20 retention contracts require the actual PostgreSQL 90-to-30 migration,
server cutoff/re-upload rejection and desktop filesystem/SQLite preservation
and clock-safety tests. See [retention behavior](../docs/retention-sync-2.0.20.md).
The unified runner sets `E2E_WEB_MODE=production`: the fixture builds and serves an
isolated production bundle under `e2e/.runtime`, with its API explicitly on loopback.
This exercises shipped assets and avoids the development module graph in browser
regressions. `node lib/up.ts` still uses development mode unless that flag is supplied.
Each run writes `test-reports/<run>/summary.json`, per-step logs, pytest JUnit and
k6 metrics. Playwright writes HTML/JUnit, screenshots and traces under `e2e/`;
Electron failure traces are attached for network chaos and the workday journey.
Any failed check produces a nonzero exit. The report includes a hash of the tested
source; changing source while tests run invalidates the report.

The regular quality workflow runs on pull requests/pushes; a larger profile runs
nightly. Production deployment depends on those jobs. The local deployment script
no longer requires a local report (owner decision, 2026-12-13): check that CI passed
on the commit first. Passing `-QualityReport test-reports/<run>/summary.json` still
checks that a passing `-Suite all` run matches the current source.
Local deployment accepts `-IdentityFile` and otherwise uses the project-specific
`~/.ssh/khaliduo_deploy` key when present; it never prompts for or stores a password.

Task achievement points run in a separately reported mandatory stage after the
ordinary regression/load stages. The baseline explicitly disables points;
`task-delivery-enable` then restarts only the disposable backend with the feature
enabled, and `task-delivery-browser.xml` must contain the named passing browser
and desktop contracts. Skipped points scenarios cannot satisfy the release gate.
The dashboard stage also executes the fractional allocation regression.

Auction houses (spec 023) follow in the same way, twice. `lib/houses.ts on` adds an
invented seed of two houses (`seed/seed_houses.py`) and restarts the disposable
backend with the feature; `lib/houses.ts off` restarts it without, on the same data.
The off run also repeats the older points and task-inbox specs. The contracts in
`scripts/quality_report.py` name each scenario, so a skipped one fails the stage.
In the ordinary `playwright` stage these specs skip themselves.

To look at the houses by hand, with work in every state:

```
node lib/houses-demo.ts     # starts the stack and prints the addresses and the invented sign-ins
node lib/down.ts            # stops it
```

`KHALIDUO_E2E_PORT_OFFSET=1000` keeps it beside another local stack; set it for both
commands. For the tracker window, build the desktop against the printed proxy port.

## Generated sequences and replay

`backend/tests/test_time_state_machine.py` uses Hypothesis to generate starts,
country changes, time passage, late heartbeats/stops and duplicate delivery.
After each step it checks event bounds, counter conservation, one open session,
and closed-ledger immutability. `frontend/desktop-agent/tests/timeStateMachine.test.ts`
uses fast-check against the actual main-process accrual and input-monitor code,
including physical/injected input, probe restart, clock changes, pauses and freezes.

Quick profiles use 25 backend examples × up to 30 steps and 100 desktop sequences
× up to 40 commands. Nightly profiles use 200 × 80 and 1000 × 100 respectively.
These are search budgets, not proof that every combination was exercised.
Hypothesis prints minimized steps and a reproduction blob; keep an explicit
regression test for every confirmed defect. fast-check prints seed/path/replayPath;
replay with `FC_SEED`, `FC_PATH`, and `FC_REPLAY_PATH`. The unified runner's `-Seed`
also sets the Hypothesis seed and records it in the report.

## Network chaos and load

The desktop talks to the HTTP test proxy, then Toxiproxy, then the API. Tests
exercise latency, jitter, bandwidth restriction, connection resets, and losing a
reply **after** server commit. Twelve concurrent copies of a heartbeat must create
one event; retries respect HTTP 429 backpressure and never accept a 500 as success.

k6 uses a dedicated temporary company and one distinct device per virtual user.
Quick load is 3 users for 12 seconds; nightly load is 20 users for 90 seconds.
It tests authenticated writes and replay, with zero failed business checks or
unexpected HTTP failures, p95 under 2 seconds and p99 under 5 seconds. HTTP 429 is
bounded/retried as normal backpressure; exhausting retries fails the business check.
Retries honor `Retry-After` with capped exponential backoff and jitter (at most
eight attempts). Backpressure and retry counts remain visible in the metrics.
The logical request latency includes backoff (p95 below 15s, p99 below 60s), in
addition to the per-attempt HTTP thresholds. Up to 120s of graceful stopping lets
already-started iterations finish their replay checks instead of hiding them.
These workloads measure this fixture; they do not establish maximum production capacity.

The replay baseline remains the default. An opt-in **production-shaped** profile
adds synthetic relevant history and the mixed periodic reads that compete with
ingestion. It uses 67 distinct employee/device sessions by default, up to eight
hours of current-day checkpoints at ten-second cadence, and one older task-linked
day containing idle transitions. The current-day window is capped at Cairo
midnight; the exact duration and row count are recorded, never assumed. No real
employee data is imported. Seeding still refuses every database except the
throwaway `127.0.0.1:55432/khaliduo_e2e` database.
After the bulk insert commits, the production-shaped seed explicitly runs
`ANALYZE` on its loaded tables before publishing the fixture. The recorded
`stats_prepared` flag distinguishes prepared planner statistics from a run that
starts with stale small-table plans. This does not claim cold filesystem caches
or reproduce the production database's hardware/network latency.

For a separate stack matching the observed production process budget, set
`KHALIDUO_E2E_CAPACITY_PROFILE=production` **before** starting it. This selects four
workers, each with five pooled DB connections plus one overflow, six thread
tokens and four ingestion slots. These are explicit test settings, not edits
to the live service; ordinary E2E runs keep their single-worker defaults.
`production-two-workers` retains the previously observed two-worker budget for
comparisons. The four-worker release uses the production host's four CPU cores
and 24 aggregate database connections/thread tokens, matching the repository's
previous aggregate budget of two workers with twelve each.
Record the capacity profile alongside the result: one worker with eight slots
does not reproduce two workers with four slots, even with equal total slots.

From the repository root, on an available isolated stack:

```powershell
$env:KHALIDUO_LOAD_SCENARIO = 'production'
node e2e/lib/load.ts
```

This first runs one simultaneous reconnect observation and an idempotent retry
per device. After that wave completes, the steady profile offers one checkpoint
per device per ten seconds using an **open arrival rate**. Independent schedules
offer each device's summary/config/tasks/projects bundle and foreground event
once per minute; the summary is followed by concurrent config/tasks/projects
requests. Each original batch response is included once in deadline, retry and
logical-completion metrics. A slow response therefore does not silently reduce the intended
checkpoint rate. The request deadline is the installed agent's six seconds;
the eight-attempt retry budget preserves the original event ID, timestamp and
payload, respects `Retry-After`, and adds jitter. A checkpoint overtaken by a
newer observation must be accepted by the owned history-replay contract.

This is a stress workload with independent transports, shaped by the selected
device count, history and request cadence; it is not an exact simulation of the
Electron client. Separate VUs do not share the desktop's per-device live-send
coalescing or `Retry-After` cooldown across checkpoints, foreground events and
metadata. When delivery takes longer than the observation interval, multiple
requests for one device can overlap and retry independently, adding transport
pressure beyond that client's coordinated delivery path. A failure at 67 devices
in this workload therefore does not establish that 67 installed clients would
fail identically.

A history-replay HTTP 200 response containing `retained` records still means
delivery is incomplete. A checkpoint may need a newer live counter to confirm
its bounds before the server can accept it. The real client retains that durable
evidence and retries later; this finite harness fails the logical operation
immediately on that semantic retention response, without waiting for a later
counter confirmation. Such a failure is not evidence of a lost record. It remains
a failed workload result under the stated full-completion gate, and is not
reclassified as a pass.

All steady schedules preallocate their full bounded VU allowance before their
timers start: `min(200, max(12, devices * 2))` per schedule, or 134 each at the
default device count. This removes dynamic VU initialization as a source of
missed arrivals. The companion profile records each schedule's preallocated and
maximum VU counts. It does not establish that previous drops came only from the
generator: slow server responses, finite retry failures and exhausted VUs remain
visible failures, and the zero-drop and exact-completion thresholds are unchanged.

The profile fails on dropped iterations, exhausted logical delivery, incomplete
checkpoint counts, failed business checks, unexpected HTTP failures, or excessive
logical latency. It records backpressure, attempts that exceed the deadline,
retry counts, and completed checkpoint/read/event counts. The standard k6 report
contains the steady run; adjacent `*-reconnect.json` and `*-profile.json` record
the reconnect run and actual synthetic scale without fixture tokens. The two
phases run sequentially so separate VU pools do not manufacture a same-device
session race. This same-day workload refuses runs close enough to Cairo midnight
to cross the date boundary; rollover/DST correctness has separate contracts.
At the default 67-device/90-second scale, the steady phase must complete exactly
603 checkpoints, 101 metadata bundles and 101 foreground events; the earlier
reconnect phase must complete all 67 initial checkpoints and their duplicate
replays. Interrupted operations cannot disappear behind a rounded-down count.
Each steady function also caps its observation index at that planned count.
If the scheduler starts an extra iteration exactly at the duration boundary,
that extra iteration performs no request; the delivery thresholds still require
every planned observation. The workload does not compensate for dropped or
unfinished planned observations by accepting extras from a later boundary.

Bounds can be reduced for a smoke check or increased for a recorded larger run:

| Variable | Default | Allowed range |
|---|---|---|
| `KHALIDUO_LOAD_USERS` | 67 | 1–100 |
| `KHALIDUO_LOAD_HISTORY_HOURS` | 8 | 1–8 per day |
| `KHALIDUO_LOAD_HISTORY_DAYS` | 1 | 0–14 older days |
| `KHALIDUO_LOAD_DURATION` | `90s` | 10–1800 seconds, in multiples of ten; `s` or `m` suffix |

Remove these environment variables after the explicit run to return to the
baseline gate. Passing a reduced fixture does not validate the 67-device scale.
This short profile is neither a full-day soak nor a maximum-capacity claim.
Slow/partial media uploads, response loss after commit, identity changes, disk
failure, restart, date boundaries and attendance corrections remain separate
correctness/chaos contracts; a successful load run cannot replace them.

## Source-wired desktop delivery load

For a closer delivery model, start the isolated stack with
`KHALIDUO_E2E_CAPACITY_PROFILE=production`, then run
`node e2e/lib/client-load.ts`. This explicitly seeds synthetic mature history
on loopback, never the configured production database. The default is 67
clients, 120 seconds of observations and a finite 120-second drain allowance.
`KHALIDUO_CLIENT_LOAD_SECONDS` controls observation duration (20–1800, multiples
of ten); `KHALIDUO_CLIENT_DRAIN_SECONDS` controls drain allowance (30–300).

The runner executes the actual desktop heartbeat, coalescing, shared-backpressure,
durable SQLite outbox, foreground reservation and retained-history functions from
source. Each synthetic identity has its own on-disk database and HTTP agent.
An initial reconnect is simultaneous; ordinary ten-second heartbeat and
minute-scale foreground/metadata schedules use distinct fixed client phases.
All planned timer captures must execute. Coalesced timer callbacks do not invent
intermediate ledger facts; the runner reports actual observations separately.
After generation stops, already captured work must drain within the finite
allowance. Retained history can wait for a newer live checkpoint to confirm its
bounds, as in the application, instead of treating a retained HTTP 200 as lost.

The oracle queries actual persisted activity rows in PostgreSQL: every created
observation must exist under its expected device/session with matching evidence,
and accepted cumulative work counters cannot fall short. The queue must empty;
p95 capture-to-persistence must remain below 15 seconds and p99 below 60 seconds.
Every client in a two-minute run must obtain at least one successful summary,
configuration, tasks and projects refresh. The generator must also keep p95
timer lateness below 500ms, so late captures cannot silently reduce offered load.
All read attempts and failures remain
visible; display requests follow their next scheduled refresh rather than an
invented eight-attempt loop. Unexpected HTTP/network failures fail the run.

This tests delivery, not 67 complete Electron instances or physical sensors.
Counters/clocks are synthetic and metadata display application is omitted.
The actual Axios transport setup and retry interceptor are loaded from source,
including six-second normal deadlines, two safe transient retries on fresh
sockets, and the retained-replay thirty-second override. Raw transport errors,
retries, recovered requests and exhausted retries are reported separately.
Exhausted transport retries fail the run; a recovered socket reset stays visible
without being misrepresented as lost application evidence.
The older independent-transport stress workload is unchanged; its failures
remain evidence with their original scope. Reports contain aggregates only;
fixture/oracle files containing synthetic tokens and identifiers stay ignored.

## Windows native checks

`e2e/native/Test-WindowsTime.ps1` tests actual OS clock/timezone changes using the
real tracking clock in a child observer. It refuses to modify a physical machine.
It requires an administrator in a disposable VM plus `KHALIDUO_NATIVE_TEST_VM=1`
or the GitHub-hosted VM context, and restores the original settings in `finally`.
The hosted Windows quality job runs those clock/timezone checks.

Actual suspend/wake additionally needs `-IncludeSleep`, a VM that supports sleep
and wake timers, and the manually dispatched `native-power.yml` workflow on a
self-hosted runner labelled `khaliduo-power-vm`. It registers a temporary wake task,
enables the shutdown privilege and checks that a >60-second suspended gap earns
no work in the clock/tick observer. It restores time/zone and removes the wake task.
This observer checks OS/clock behavior; full hardware input hooks, the signed
installer and Windows login/shutdown still need the manual Windows checklist.
An unavailable native VM is reported as blocked, never as a passed native test.

Local Electron test windows carry a yellow **TEST ONLY / Local database** badge
and suppress focus/topmost behavior so the employee's installed app can stay in
front. Background test windows also refuse native keyboard/mouse input; Playwright
uses CDP input, so a developer's Enter key cannot answer a test idle alert.
CI sets `E2E_FOREGROUND=1` for actual window activation behavior. The native
input probe is replaced only in unpackaged runs with an explicit isolated test
profile; packaged apps always retain their real probe.
Electron's process-local `TZ` explicitly matches the seeded company timezone,
including on UTC CI hosts; this never changes the developer's Windows settings.

## Run

```sh
cd e2e
npm run e2e            # everything
npm run e2e:journey    # the full workday, desktop + website (~15 min)
npm run e2e:web        # website: auth, permissions matrix, admin workflows
npm run e2e:desktop    # desktop: smoke + edge cases
npm run e2e:report     # open the HTML report (traces, screenshots, videos on failure)
```

Each run starts a fresh stack (`global-setup.ts`) and tears it down afterwards.

For fast iteration, keep one stack up and reuse it:

```sh
node lib/up.ts                                   # start once
E2E_REUSE_STACK=1 npx playwright test web/auth.spec.ts
node lib/down.ts                                 # stop
```

Note that reusing a stack keeps earlier data. The journey expects a fresh database (Dina must have no open session), so restart the stack before rerunning it.

## What runs where

| Piece | Where | Notes |
|---|---|---|
| Postgres 16 | Portable Windows cluster or Docker `khaliduo-e2e-postgres`, `127.0.0.1:55432` | fresh disposable data per run |
| Backend | `127.0.0.1:8010` | started with cwd `e2e/.runtime`, so `backend/.env` (production) is never read |
| Desktop proxy | `127.0.0.1:8011` | sits between the app and the backend; tests switch it offline or make it return a fixed status |
| Toxiproxy | API `127.0.0.1:8477`, proxy `127.0.0.1:8012` | loopback-only network fault injection |
| Website | `127.0.0.1:5175` | Vite dev server with `VITE_API_BASE_URL` pointing at 8010 |
| Desktop app | built `dist-electron-khaliduo`, launched by Playwright | throwaway profile per simulated computer (`KHALIDUO_E2E_USER_DATA_DIR`) |

Logs are in `e2e/.runtime/logs/`, and seeded ids and credentials in `e2e/.runtime/seed.json`.

## Seed (`seed/seed_e2e.py`)

- Company "Khaliduo E2E" (Africa/Cairo) with saved breaks switched on (a financial policy period since 1 January), an idle threshold of 1 minute, and screenshots off.
- Admins: `super`, `hr`, `lead` (team owner of Team Alpha), and `custom` (custom permissions).
- Employees: `day` (Dina, the journey), `late` (Lamia), `other` (Omar, Team Beta), `archive` (Adel).
- Shifts are built around the moment the suite starts (started 25–30 min ago), so no test waits for a real clock time.

## Native seams

These are faked from the test through `electronApp.evaluate`, with no app code changes:

- **Idle:** `powerMonitor.getSystemIdleTime` is replaced (`desktop.goIdle(s)` / `desktop.becomeActive()`).
- **Lock and sleep:** `powerMonitor.emit(...)`.
- **Native dialogs:** `dialog.showMessageBox` answers from a queue (`desktop.answerNextDialog(i)`).
- **External links:** `shell.openExternal` is recorded (`desktop.openedUrls()`), for example the employee-portal handoff.
- **Network:** the proxy's `setNetwork({ kind: "offline" })`.

The only app change is `KHALIDUO_E2E_USER_DATA_DIR` in `electron/main.ts`. It is honoured in unpackaged runs only, and keeps tests off the developer's real `%APPDATA%\khaliduo-dev` identity.

## Not covered here

- **Auto-update and installer:** these only run in a packaged build and install silently. They are covered by unit tests.
- **Real hardware input-probe checks, real screenshots, and the tray menu UI.** The real input-monitor logic is covered by behavior/property tests with deterministic reports.
- **Midnight rollover:** covered by backend pytest and desktop timezone/property tests.
