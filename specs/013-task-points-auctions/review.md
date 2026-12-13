# Task delivery implementation review

Branch: `feature/task-points-auctions`  
Base: `d97118065ad484e4f328cd47f781e5822175a4f1`  
Review date: 2026-12-12 (Africa/Cairo)

## Follow-up release verification

The owner subsequently authorized completing the remaining release scenarios and
testing the installed desktop on this Windows host. Candidate version is 2.0.22;
the initial installed baseline was independently observed as signed version 2.0.20.
The earlier results below describe implementation closeout, not final release
approval. The authoritative follow-up result is the source-bound all-suite
`test-reports/<run>/summary.json` and the separate private native upgrade report.

Six additional browser scenarios passed before the full gate: employee request
approval/rejection; shared required-creativity work with testing and manager
returns, revision retesting and one divided bonus; optional creativity; tied
auction selection; no-offer reopen/direct fallback; and a correction committed
before its response is lost, then retried exactly once. These found and fixed
the empty-policy request page crash (the shared transport normalizes null to
an empty object), plus ambiguous native-select labels.

The release runner now requires a separate points-on stage and executed named
contracts, preserving the feature-off baseline. Its gate regressions pass
(31 cases), including rejection of missing stages and skipped scenario variants
in both full-suite and standalone integration checks. The first nightly attempt
was deliberately interrupted during backend tests to close this CI gate gap;
that incomplete run is retained and is not passing evidence.
The subsequent expanded run exposed a workspace query-budget regression
(16 queries against an unchanged limit of 15). Reading effective permissions
once per workspace request fixes it without weakening privacy or the limit.
The existing budget regression plus delivery/query tests passed (21 cases).
That failed run was interrupted after reaching 94%; final release evidence
must come from the rerun against the corrected source.
That rerun passed 1140 backend tests (three PostgreSQL-only skips), all 493
desktop Node tests, 117 dashboard tests, strict types and production asset
retention. Stack startup then found another checkout occupying the default test
ports. Its web helpers, inadvertently stopped by the legacy ancestor-prefix
cleanup, were restored; its PostgreSQL/data were never stopped, reset or reused.
The harness now validates an explicit port offset and exact helper-directory
ownership, with checkout-scoped Docker names and unchanged loopback/database
guards. The current task uses offset 1000. Eight Node isolation regressions and
41 Python gate/port regressions passed before the new final-source run.
Preflight on offset 1000 passed all nine task browser/desktop journeys, all three
PostgreSQL concurrency contracts, the actual PID-reuse lifecycle check, and a
quick k6 run (423/423 checks, p95 request latency 130.58 ms, three users for 12 s).
This is synthetic fixture evidence, not a production capacity guarantee.
The minimal tool-handoff fixture was updated to copy the runner's new port
dependency. Architecture validation remains before Node-dependent checks, so a
real architecture failure remains visible after advisory warnings. Handoff,
gate and Python-port checks passed together (55 cases) before the final rerun.
Native upgrade preparation preserves the current installed binary/profile and
uses synthetic test identity and loopback services; no production feature
activation, task write or publication is authorized by this verification step.
The complete automated nightly report `20261212-183306-040200-20261212` passed
against its exact source: 1150 backend cases (three PostgreSQL-only skips),
493 desktop, 117 dashboard, 188 PostgreSQL, 154 legacy browser/journey cases,
and all nine separately enabled task scenarios. All 5728 k6 checks passed
with 20 users for 90 seconds (p95 request latency 542.50 ms). Cleanup and
the actual PID-reuse lifecycle check passed; the report validator accepted
its source fingerprint. This report remains evidence for that revision.
During closeout, the real installed app automatically updated from the live
feed to a different 2.0.21 artifact (SHA256 differs from our local candidate).
Device evidence confirms signed 2.0.21, but cannot certify this feature's native
build. Version 2.0.22 is reserved locally to avoid reusing that live version;
the final source-bound gate must be rerun after this version change.
Controlled native installation/update and the actual Windows toast click remain
unexecuted: the Windows UI helper could expose the normal Close dialog, but
could not activate its controls. No force-stop, profile parking, installation,
or publication was performed by this test. A clone plus NSIS `/D` was rejected
because the unchanged app GUID still invokes the registered original uninstaller.

The 2.0.22 rerun `20261212-191441-941792-20261212` is **failed**, not passing
release evidence: an expired-access browser test navigated while the dashboard's
refresh response was being lost. The first request consumed the old refresh
token; the destination retried it and was sent to login. Its trace/network
evidence is retained privately. All other 153 ordinary browser/journey cases,
1150 backend cases, 493 desktop cases, 117 dashboard cases and 188 PostgreSQL
cases passed in that run; load and points-on stages were not reached.

The repair adds explicit refresh replacement lineage in additive migration
`20261212_000078`. A random request UUID, retained separately as a token
fingerprint plus request id, permits recovery of the same active replacement
for at most 60 seconds. No bearer token is copied into retry metadata or stored
in cleartext in the database. Legacy requests without a key retain one-use
rotation. Parent revocation, replacement and request hash commit atomically;
retry does not extend the refresh record's timestamps. Logout follows scoped
lineage even when the browser never received its first replacement response.
PostgreSQL credential transactions use a company/admin-scoped advisory mutex
before existing business locks; password reset and forgot-password follow the
same ordering. The client invalidates logout locally before waiting for HTTP,
rejects cleared/replaced ownership, and preserves the current pair when a late
same-account profile response arrives.

Independent source/security review found no remaining confirmed blocker in that
repair. Focused evidence: 52 backend/gate cases; 18 Node auth cases; strict
dashboard types; 28 real PostgreSQL cases including refresh/logout, self password
change/reset, archive, demotion, delete and forgot/reset races; nine browser
cases, followed by all three dedicated auth chaos cases again. An initial PG
fixture's reserved `.invalid` email was corrected to a valid synthetic address;
that failed preflight remains recorded. The expired-only test now corrupts the
destination document; lost response, delayed logout and late cross-tab profile
replies have separate mandatory contracts rather than being omitted.
Self change/reset-password revocation is covered. Legacy administrative password
edit behavior and the existing access-JWT expiration policy are unchanged.
Desktop source/artifact 2.0.22 was unchanged by this web/backend auth repair.
The complete source-bound gate must run again after these changes; final current
results belong in the ignored release report, not this historical checklist.

## Result

Implemented in the active dashboard, backend, employee portal and desktop source. Scoped Kit Review disposition: **READY_FOR_REVIEW**, with no outstanding confirmed findings. This is not an all-suite release certification or a production deployment. Source fingerprints are recorded in `reviewed-source.sha256`.

The workflow supports direct assignment, selected-member and whole-team reverse auctions, employee work requests, divided rewards, independent testing, published creativity criteria, final approval with up to 20% bonus, and append-only point corrections/history. Desktop uses quiet task rows, notifications and authenticated portal handoff. New installs default to light; saved preferences remain effective. Existing attendance/payroll point calculations are unchanged.

## Verification

| Check | Result |
| --- | --- |
| Domain, HTTP delivery, project permission and query tests | 60 passed |
| Final delivery suite, including archived task/project/team notification regression | 15 passed |
| Real PostgreSQL concurrent bids, awards and review/return decisions | 3 passed |
| Desktop Node suite, including notification identity/backpressure/theme | 493 passed |
| Fractional helper-share regression | 1 passed |
| Dashboard and desktop builds | Passed |
| Strict dashboard, desktop renderer and Electron type checks | Passed |
| Backend/frontend architecture and Ruff F821 | Passed |
| Final production-build browser and real Electron flows | 3 passed (2 web + 1 desktop, 39.2 s) |

The PostgreSQL harness migrated a disposable database to the new head and exercised downgrade/re-upgrade with a synthetic legacy record preserved. Kit 1 additionally checked SQLite schema parity and migration preservation. No real database migration was executed.

Backend test warnings include the existing short synthetic JWT fixture key and Starlette/httpx deprecation. They are not test failures. Protected-rules output is advisory; no protection rules were changed.

Final browser coverage created a task using the actual Kanban form, submitted employee evidence, passed independent testing, approved a 20% bonus, checked history and recorded a reasoned correction. Auction coverage checked delivery deadline visibility, a 32-point offer and invitation privacy. Real Electron coverage checked light default, owned task rows, authenticated browser handoff, unread notification clearing and an auction offer. The focused protected-rules check emitted six advisory warnings, with no blocking failure.

Reproduction commands (repository root unless stated):

```text
backend/.venv/Scripts/python.exe -m pytest backend/tests/test_task_points.py backend/tests/test_task_delivery.py backend/tests/test_project_permissions.py backend/tests/test_project_queries.py -q
backend/.venv/Scripts/python.exe -m pytest backend/tests/test_task_delivery.py -q
backend/.venv/Scripts/python.exe scripts/check_architecture.py
backend/.venv/Scripts/python.exe -m ruff check backend/app backend/tests/test_task_points.py backend/tests/test_task_delivery.py --select F821
node frontend/admin-dashboard/scripts/check-architecture.mjs
node --experimental-strip-types --test frontend/admin-dashboard/src/features/task-delivery/allocations.test.ts
npm --prefix frontend/desktop-agent test
npm --prefix frontend/desktop-agent run build
node lib/contracts.ts --task-delivery-only                       # cwd: e2e
node node_modules/@playwright/test/cli.js test web/task-delivery.spec.ts desktop/task-inbox.spec.ts   # cwd: e2e; prepared opt-in disposable stack
```

The final isolated stack used `KHALIDUO_E2E_TASK_POINTS=true`, `E2E_WEB_MODE=production` and the existing E2E runner. Dashboard type validation used `tsc --noEmit`; desktop validation used its renderer and Electron configurations. Local logs/traces and synthetic credentials remain ignored under `e2e/.runtime`, `e2e/test-results` and `e2e/playwright-report`.

Earlier failed runs remain visible in ignored local reports: a mistyped test filename collected no tests; a model-folder Node test violated architecture and was moved to the feature test location; Electron initially waited behind the existing start-work confirmation, now explicitly declined by the test. A browser run was interrupted by a test-stack rebuild and repeated after the service was available. These failed attempts are not counted as passing evidence.

## Review coverage

### 2026-12-13 isolated Windows and layout follow-up

The owner keeps the production desktop running during working hours. A private
Task Lab uses a different application id, NSIS GUID, executable, Start Menu link,
profile, updater cache and loopback feed. Its bootstrap suppresses host startup
and legacy-install repair and blocks native screen acquisition. These are
explicit lab-only deltas, not changes to production tracking. Actual signed
2.0.21-to-2.0.22 lab updates and selected enrollment, saved-theme and owned-file
preservation assertions passed. Native `show` and the new toast in Windows
history were observed, but the owner did not see the banner and the OS-click
assertion timed out; this is not passing click/handoff evidence. The Lab results
predate the final padding correction. Final renderer verification is separate;
the Lab does not certify the production installer identity, login, power or clock.

The owner then exposed a Tasks layout defect missed by text-visibility checks.
Shared `container-type: size` plus automatic horizontal margins collapsed the
page to 40 px, leaving the title 0 px wide and one character per line. Giving
the task page an explicit full width and minimum width zero fixes the default
size. A subsequent maximized-size check also found shared viewport-centering
padding consuming the already bounded page: title width 128 px at 1920 px and
0 at 2560 px. Tasks now overrides only its horizontal padding to 16 px, retaining
the 1120 px maximum, centering, vertical spacing and other pages' existing rules.
Actual rebuilt-CSS diagnostics at 980/1280/1920/2560/3840 px keep the title at
least 636 px wide and one line high. The real Electron contract verifies actual
viewport widths 1280/980/2560, title width over 240 px, at most three lines, fully
visible actions and no horizontal overflow, then retains handoff/auction checks.
Both original and wide regressions failed their respective old builds with title
width 0. Final expanded execution passed (one contract, 19.8 seconds). Separate
read-only review found no material blocker; parent execution is the test evidence.

The corrected, unpublished production candidate remains version 2.0.22, with
Authenticode Valid, 120087752 bytes and SHA256
`efd5eb5fd160187f472aedeaa4c9f36f29c65b88c5671d22612fa8f23761fb52`.
It supersedes the earlier local `f9231bc2...` and `e0399fe4...` artifacts and is
retained privately in
`test-reports/task-native-20261213/production-candidate-2.0.22-layout-complete`.
The original signed 2.0.21 remained running with its original process identities,
executable/ASAR hashes, startup values and trusted certificate stores intact.
The initial uninstall-registry snapshot was empty; only the current original
registration postcondition is verified, not a before/after registry comparison.
No original profile was parked and no original process was targeted by the Lab.

The previous passing all/nightly report with fingerprint `e4f72a3f...` predates
this renderer correction and cannot validate current source. Final release
evidence must come from a new matching all-suite report after the updated source
manifest is frozen. The intermediate 20261213-094337 run was intentionally stopped
during backend tests to complete the maximized-size correction; its raw running
report and interruption reason remain preserved and are not passing evidence.
Earlier failed/partial Lab attempts and both red geometry regressions remain
private and are never relabelled as passing.

An independent, read-only Kit Review covered the four implementation kits and final source, using backend, security and verification lenses. The reviewer did not run stateful tests concurrently with the parent agent. Parent-executed checks are distinguished from the reviewer's own source inspection.

Resolved findings include legacy completion bypasses, private bid leakage through activity records, team-transfer/derived-task loopholes, archive and feature-disable guards, concurrent decision lock order, fractional share rounding, collaborator submission, inaccessible correction recipient selection, and archived-work desktop notifications. Current delivery revisions must pass testing; participants cannot review their own work; one task distributes one award. Corrections use idempotency keys, retain reasons and cannot exceed the original participant award.

R08 consequence: the new points ledger changes task delivery and review behavior, but never feeds payroll or hour-based rewards. R05 consequence: notification reads and portal handoffs capture their owner and discard responses after an account change. No clock, power, input-classification or accrual algorithm was changed.

## Activation and recovery

`TASK_POINTS_ENABLED` defaults to `false`. Feature-off does not permit completion of an existing points agreement without its testing/award checks.

For a separately authorized publication:

1. Back up the existing database and retain the previous deployable backend/web artifacts; verify the restore procedure.
2. Upgrade through additive migrations `20261212_000077` and `20261212_000078` before deploying the new backend workers. Task delivery and refresh-token model queries require their columns even with points disabled. No seeding or connection changes are required.
3. Deploy the backend and dashboard with existing tools. Explicitly enable `TASK_POINTS_ENABLED=true` and confirm manager permissions. Standard role presets include the new capabilities; custom roles require explicit grants.
4. Build and publish the desktop installer through the existing release tools if desktop distribution is requested. The source build here is not an installed-device version claim.
5. Smoke-test one direct task and one auction, including testing, approval, history and an employee desktop handoff.

For temporary recovery, disable the feature flag and retain the new tables and point history. Pending published agreements remain guarded until re-enabled. Do not downgrade/drop the ledger after real awards have been recorded; recover from a verified backup or use a forward fix.

At initial implementation closeout, production deployment, live writes/migration,
installer publication, native OS-toast certification, load testing and the complete
source-bound gate had not been performed. The follow-up history above and the
current ignored release report distinguish later executed checks from unrun work.
`reviewed-source.sha256` records SHA256 after normalizing text line endings to LF,
matching the release gate's source-normalization policy.

## General publication integration — 2026-12-13

The owner explicitly requested general publication after the native evidence gaps
were explained. Commit `3be4300` preserves the previously tested task feature.
Merge `bbaea98` integrates the already deployed `69fb45b` sync-reliability changes
without rewriting published history. The merged desktop retains serialized direct
delivery, busy-read retries and the existing queue ownership guards. Production
capacity remains the deployed four-worker configuration. Combined PostgreSQL
coverage retains both heartbeat/history-cache and task-delivery/auth-retry suites.
The mature-history load tools now use the same guarded offset ports as the main
E2E stack. Version 2.0.22 remains unpublished and must be rebuilt from merged source
with locked dependencies and the actual-ASAR production dependency verifier.

The earlier all/nightly fingerprint `362ba7f5...` is historical after this merge.
A new matching all-suite report is required before publication; its private
deployment record must identify the new installer hash and actual deployed commit.
Native show/history delivery does not certify the actual Windows click. The Lab
upgrade predates the final renderer and merged sync code, so it does not certify
the exact new production installer. These gaps remain visible even when the owner
chooses publication; no incomplete native check is relabelled as passed.

Correction to the earlier original-state observation: the final process/program
file comparison still matched, but the startup comparison failed and the saved
enrollment was absent. The original log recorded startup disabled at 11:35:59 Cairo
on 13 December, with the identity file updated in the same second. The initiating
cause was not established. Later the owner said they had performed sign-up and
deprioritized this counter issue; that does not establish its root cause. No
identity restoration, manual work-time credit or source tracking change was made
to hide the mismatch. Private final audit evidence supersedes the earlier claim
that startup remained unchanged throughout the entire experiment.

The first merged all/quick run `20261213-143129-424334-20261213` failed its
PostgreSQL stage: two deployed read-contract test modules still required the
default port55432, whereas this checkout uses the isolated offset1000 port56432.
They now share the validated `port_layout()` guard, retaining exact loopback and
synthetic-database-name checks. GitHub's offset-zero unit/integration/native-clock
jobs passed the preceding source; they do not substitute for a new matching local
all-suite run after this test-only correction. The failed run remains failed.
