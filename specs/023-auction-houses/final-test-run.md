# Final test run: the running list

**Nothing in this list is waiting to be run.** Every file below runs in the quality gate, except the Monitoring stage and the
deploy rehearsal, whose commands are under "Commands". A run writes its numbers and its commit to `test-reports/<run>/summary.json`.
A result counts only for the commit it names: when the code or `main` changes, run it again.

How many there are on 30 December 2026, before `main`'s fingerprint work: backend 4,445 (28 of them need PostgreSQL and run there),
PostgreSQL 325, dashboard, portal and scripts 851, tracker 644. End to end the specs of the points and of the houses skip themselves with
the feature off and run in the later stages, so each runs once.

- **The feature switched off:** the backend runs with it off unless a test turns it on. The older test files are the ones
  on `main`; four of them only gained cases or a helper (`conftest.py`, `test_quality_gate.py`, `adapters.test.ts`,
  `admin-navigation.test.ts`). The end-to-end projects ran with the feature off first, and the switched-off specs again
  after it had been on.
- **The 17 scenarios of spec section 15:** `test_auction_acceptance.py` 1 to 9 and `test_auction_acceptance_work.py` 10
  to 17. **The settings (104):** `test_auction_settings.py` and `test_auction_settings_effect.py`.
- **Do the guards guard?** In a throwaway copy, another person's bid points were added to an employee's auction answer: 52
  cases of `test_auction_lot_sealed.py` failed. In another, `/attendance/daily` took the portal sign-in of a house
  manager: 2 cases of `test_auction_portal_managers.py` failed. The untouched copy passed all 191.
- **Not PostgreSQL in the backend run:** 28 tests skip there and run with the PostgreSQL tests.
- **Fault found in the feature:** migrations 101 and 102 could be undone over linked accounts and task requests, and would
  have lost them without a word. They now refuse, like the ones before them.
- **Year end:** `workday.spec.ts` asked for leave a week ahead and read this year's balance. It now reads the year of the leave.
- **Monitoring:** `test_auction_tracking.py` shows the same day counted the same on its sheet for an old task, a house task
  and no task, with the feature on and off, and its screenshots named after the house task.
- **Two tests that depended on the ones before them:** `devices.spec.ts` now finds a computer by its own name cell, and
  `seed_houses.py` saves the three crests together.
- **Time limit:** every backend test stops after 300 seconds.
- **Left alone, not from this feature:** the 500 on an employee's first portal visit of the day (fixed on
  `fix/attendance-first-visit`), the type errors outside this feature, and the formatting that
  `npm run lint` still reports in 26 dashboard files this feature did not touch. The files it added or changed are clean. `test_job_descriptions.py`, listed here before as failing on `main` too, failed only between midnight and 02:00 in Cairo: the days that a job description waits mixed UTC and the server's own time zone. Fixed in M8.

## Test files

| File | Milestone | |
|---|---|---|
| `backend/tests/auction_world.py` | M2, M3, M4 | new, shared helpers, holds no tests |
| `backend/tests/test_auction_houses.py` | M1, M2, M3, M6 | new |
| `backend/tests/test_auction_settings.py` | M1, M3, M4, M5, M6 | new |
| `backend/tests/test_auction_tasks.py` | M1, M2, M3, M4, M5, M6, M7 | new |
| `backend/tests/test_auction_scope.py` | M1, M2, M3 | new |
| `backend/tests/test_auction_tracking.py` | M1, M2, M3 | new |
| `backend/tests/test_auction_flag_off.py` | M2, M3, M4, M5, M6, M7 | new |
| `backend/tests/test_auction_rounds.py` | M2, M3, M4, M6 | new |
| `backend/tests/test_auction_bids.py` | M2, M3, M4, M5 | new |
| `backend/tests/test_auction_sealed.py` | M2, M3, M4, M5, M6, M7 | new |
| `backend/tests/test_auction_clock.py` | M2 | new |
| `backend/tests/test_agent_ingestion.py` | M1 | existing, changed |
| `backend/tests/test_session_tracking.py` | M1 | existing, changed |
| `frontend/admin-dashboard/src/features/auction-houses/auction-houses.test.ts` | M1, M2, M3, M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/settings.test.ts` | M1 | new |
| `frontend/admin-dashboard/src/features/auction-houses/work.test.ts` | M1, M2, M3, M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/activity.test.ts` | M1, M3 | new |
| `frontend/admin-dashboard/src/features/auction-houses/errors.test.ts` | M1, M3 | new |
| `frontend/admin-dashboard/src/features/auction-houses/auctions.test.ts` | M2, M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/auction-terms.test.ts` | M2, M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/compare.test.ts` | M2, M3 | new |
| `frontend/admin-dashboard/src/lib/task-label.test.ts` | M2 | new |
| `frontend/admin-dashboard/src/lib/admin-navigation.test.ts` | M1 | existing, changed |
| `frontend/admin-dashboard/src/components/employee-workspace/adapters.test.ts` | M2 | existing, changed |
| `frontend/desktop-agent/tests/auctionBridge.test.ts` | M1, M2, M3, M4 | new |
| `frontend/desktop-agent/tests/taskMemory.test.ts` | M2 | new |
| `frontend/desktop-agent/tests/houseNotices.test.ts` | M2, M3 | new |
| `frontend/desktop-agent/tests/continueTask.test.ts` | M2 | new |
| `backend/tests/data/auction_points.json` | M3 | new, shared cases for both points calculators, holds no tests |
| `backend/tests/test_auction_bidder_managers.py` | M3, M4, M5 | new |
| `backend/tests/test_auction_delivery.py` | M3, M4 | new |
| `backend/tests/test_auction_evidence.py` | M3, M4 | new |
| `backend/tests/test_auction_hidden_shares.py` | M3 | new |
| `backend/tests/test_auction_points.py` | M3 | new |
| `backend/tests/test_auction_reviews.py` | M3, M7 | new |
| `backend/tests/test_auction_shares.py` | M3, M4 | new |
| `backend/tests/test_auction_tickets.py` | M3 | new |
| `frontend/admin-dashboard/src/features/auction-houses/bid-drafts.test.ts` | M3, M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/handing-in.test.ts` | M3 | new |
| `frontend/admin-dashboard/src/features/auction-houses/helper-shares.test.ts` | M3 | new |
| `frontend/admin-dashboard/src/features/auction-houses/house-notices.test.ts` | M3 | new |
| `frontend/admin-dashboard/src/features/auction-houses/points.test.ts` | M3 | new |
| `frontend/admin-dashboard/src/features/auction-houses/shares.test.ts` | M3 | new |
| `backend/tests/data/auction_lots.json` | M4 | new, shared cases for the bulk and split sums in both languages, holds no tests |
| `backend/tests/test_auction_lot_awards.py` | M4 | new |
| `backend/tests/test_auction_lot_bids.py` | M4 | new |
| `backend/tests/test_auction_lot_sealed.py` | M4, M5 | new |
| `backend/tests/test_auction_lot_sums.py` | M4 | new |
| `backend/tests/test_auction_lot_terms.py` | M4 | new |
| `backend/tests/test_auction_own_work.py` | M4, M5 | new |
| `backend/tests/test_auction_part_awards.py` | M4 | new |
| `backend/tests/test_auction_pieces.py` | M4, M5 | new |
| `backend/tests/test_auction_rest.py` | M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/lots.test.ts` | M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/award.test.ts` | M4 | new |
| `frontend/admin-dashboard/src/features/auction-houses/lot-bids.test.ts` | M4 | new |
| `backend/tests/auction_routine_world.py` | M5 | new, shared helpers for routines, holds no tests |
| `backend/tests/test_auction_performance.py` | M5 | new |
| `backend/tests/auction_manager_world.py` | after M9 | new, shared helpers for managers chosen from employees, holds no tests |
| `backend/tests/test_auction_house_managers.py` | after M9 | new: who can be chosen, unlinked managers kept, own bid and own work |
| `backend/tests/test_auction_portal_managers.py` | after M9 | new: what the portal sign-in opens, and that it opens nothing else in the dashboard |
| `backend/tests/test_auction_manager_people.py` | after M9 | new: sign-in, archive, restore, delete, a new role, Users |
| `backend/tests/test_auction_account_links.py` | after M9 | new: linking and unlinking an account |
| `backend/tests/test_auction_own_sign_in.py` | after M9 | new: linking, unlinking and everything after it leave both sign-ins alone; migration `20270103_000101` |
| `backend/tests/test_auction_after_return.py` | after M9 | new: the earlier price and managers' comments after work came back |
| `backend/tests/test_house_notices_off.py` | after M9 | new: the old notice lists with the feature on and off |
| `backend/tests/test_auction_managers_migration.py` | after M9 | new: migration `20270102_000100` up and down |
| `frontend/admin-dashboard/src/features/auction-houses/managers.test.ts` | after M9 | new: finding people, team leaders, saving managers |
| `frontend/admin-dashboard/src/features/auction-houses/guide.test.ts` | after M9 | new: the guide is complete in both languages and uses real screen names |
| `backend/tests/test_auction_accounts.py` | after M9 | new: accounts linked to no employee |
| `backend/tests/auction_request_world.py` | Requests | new, shared helpers for task requests, holds no tests |
| `backend/tests/test_auction_requests.py` | Requests | new: asking, answering, own request, chain, points, time while it waits |
| `frontend/admin-dashboard/src/features/auction-houses/task-requests.test.ts` | Requests | new: what is checked and sent, and when it goes back |
| `backend/tests/conftest.py` | after M9 | existing, changed: one event loop for the test client |
| `backend/tests/test_auction_routine_employees.py` | M5 | new |
| `backend/tests/test_auction_routine_next.py` | M5 | new |
| `backend/tests/test_auction_routine_stats.py` | M5 | new |
| `backend/tests/test_auction_routines.py` | M5 | new |
| `backend/tests/test_auction_veil.py` | M5, M6 | new |
| `backend/tests/auction_strike_world.py` | M6 | new, shared helpers for failure, strikes and bans, holds no tests |
| `backend/tests/test_auction_bans.py` | M6 | new |
| `backend/tests/test_auction_failure.py` | M6 | new |
| `backend/tests/test_auction_strikes.py` | M6 | new |
| `backend/tests/auction_points_world.py` | M7 | new, shared helpers for points and statistics, holds no tests |
| `backend/tests/test_auction_leaderboard.py` | M7 | new |
| `backend/tests/test_auction_statistics.py` | M7 | new |
| `backend/tests/test_auction_point_history.py` | M7 | new |
| `backend/tests/test_auction_points_not_pay.py` | M7 | new |
| `backend/tests/test_auction_acceptance.py` | Acceptance | new, scenarios 1 to 9 of `spec.md` section 15 |
| `backend/tests/test_auction_acceptance_work.py` | Acceptance | new, scenarios 10 to 17 |
| `backend/tests/auction_setting_checks.py` | Acceptance | new, one check for each key of the settings catalogue, holds no tests |
| `backend/tests/auction_setting_probes.py` | Acceptance | new, what a person does to see a rule at work, holds no tests |
| `backend/tests/test_auction_settings_effect.py` | Acceptance | new, every rule works at every level and the nearer level wins |
| `e2e/tools/test_auction_houses_postgres.py` | Acceptance | new, two people at the same moment, runs only on the disposable PostgreSQL |
| `e2e/tools/test_auction_houses_migrations.py` | End to end | new, the nine migrations over old rows: up, down, refused, up again, and the old screens with the feature off; only on the disposable PostgreSQL |
| `e2e/tools/postgres_contracts.py` | Acceptance | existing, changed: runs the two files above, alone with `--auction-houses-only` |
| `e2e/seed/seed_houses.py` | End to end | new, two invented houses with people and work in every state, holds no tests |
| `e2e/lib/houses.ts` | End to end | new, restarts the local backend with or without the feature, holds no tests |
| `e2e/lib/houses-demo.ts` | End to end | new, the same stack to look at by hand, holds no tests |
| `e2e/fixtures/houses.ts` | End to end | new, shared helpers, holds no tests |
| `e2e/web/auction-houses.spec.ts` | End to end | new, bid, award, quantity, parts, routine, take back, strikes, network traffic |
| `e2e/web/auction-houses-pages.spec.ts` | End to end | new, every screen in English and Arabic |
| `e2e/web/auction-houses-work.spec.ts` | End to end | new, a declined share, a manager who bids, screenshots by rule, files, a rule changed while publishing |
| `e2e/web/auction-houses-points.spec.ts` | End to end | new, last month against all time, and a person against the average |
| `e2e/lib/proxy-server.ts` | End to end | existing, changed: can keep the answers the tracker receives, holds no tests |
| `e2e/desktop/auction-houses.spec.ts` | End to end | new, one task from publishing to posted points through the tracker |
| `e2e/web/auction-houses-off.spec.ts` | End to end | new, runs with the feature off |
| `e2e/desktop/auction-houses-off.spec.ts` | End to end | new, runs with the feature off |
| `scripts/quality_report.py` | End to end | existing, changed: names the scenarios that must have run |
| `scripts/test_khaliduo.py` | End to end | existing, changed: the stage, and the unit tests of the feature in the dashboard step |
| `backend/tests/test_quality_gate.py` | End to end | existing, changed: the new steps and result files |

Also changed for managers chosen from employees (28 December 2026), and run again since:
`backend/tests/auction_world.py`, `test_auction_acceptance.py`, `test_auction_failure.py`,
`test_auction_flag_off.py`, `test_auction_houses.py`, `test_auction_sealed.py`, `test_auction_tasks.py`,
`test_auction_settings.py` (unchanged, uses a changed helper), the dashboard's `auction-houses.test.ts` and
`strikes.test.ts`, `e2e/seed/seed_houses.py`, `e2e/lib/houses-demo.ts`, `e2e/web/auction-houses-off.spec.ts`
and `e2e/tools/test_auction_houses_migrations.py`.
Not covered by a test: a routine keeping a house-only manager among its acceptors, two people linking or bidding at the same moment on PostgreSQL, and a browser test of
Manage houses opened from the portal (opened by hand in the local demo only).

The end-to-end specs were written with the milestones and run on 29 Dec 2026, on and off.

### Columns and the tracker window (30 December 2026)

| File | What |
|---|---|
| `backend/tests/test_auction_columns.py` | new: the cap and counts, order, pages of 50, filters, kinds, who sees what, feature off |
| `backend/tests/test_auction_settings.py`, `test_auction_settings_effect.py`, `auction_setting_checks.py`, `auction_setting_probes.py` | changed: `board.column_cards`, 104 settings |
| `backend/tests/test_auction_sealed.py`, `test_auction_scope.py`, `test_auction_portal_managers.py`, `test_auction_veil.py` | changed: the two new addresses, their number of queries, and that the order does not tell a hidden price |
| `frontend/admin-dashboard/src/features/auction-houses/column-page.test.ts` | new: address, filters, sorting, remembered view, words of a row |
| `frontend/desktop-agent/tests/auctionBridge.test.ts` | changed: the new address and what it refuses |
| `frontend/desktop-agent/tests/managerView.test.ts` | new: what the managers' view may load |
| `e2e/web/auction-houses-columns.spec.ts` | new: 150 cards in one column in the dashboard and in the portal |
| `e2e/desktop/auction-houses-manager-view.spec.ts` | new: Manage houses closed in every way, its sign-in, and what it refuses to load |
| `backend/tests/test_deploy_recovery.py` | new: what the deploy does when a migration fails |
| `e2e/deploy/` | new: the whole deploy rehearsed in a container |
| `e2e/tools/test_auction_houses_migrations.py` | changed: a migration gives up after 5 seconds when a table is in use |
| `e2e/journey/workday.spec.ts` | changed: the pause must stop the clock entirely, once the server knows of it |
| `e2e/desktop/auction-houses-screens.spec.ts` | new: 150 cards in the tracker; every screen for an employee in a house, in none, and a house manager without a dashboard account |
| `backend/tests/test_auction_tasks.py` | changed: the counts beside the cards, the reader's id in the status |
| `e2e/fixtures/houses.ts`, `e2e/fixtures/api.ts`, `scripts/test_khaliduo.py`, `scripts/quality_report.py` | changed: the invented column, one more person, the two specs in the stage and in what must have run |

### M8: the old projects and tasks removed

**Removed, because all they tested is gone:**

| Test | What it tested |
|---|---|
| `backend/tests/test_project_queries.py`, `test_task_creation_responses.py` | Lists and answers of the old project and task addresses |
| `backend/tests/test_task_delivery.py`, `test_task_points.py`, `e2e/tools/test_task_delivery_postgres.py` | Old points, auctions and approvals (spec 013) |
| `backend/tests/test_task_metric_selection.py` | `/task-metrics` |
| `test_project_permissions.py`: 2 of 4 | Project rights. The other two are now `test_tracking_settings_permissions.py` |
| `test_team_authorization.py`: 17 | Old task lists, stages, workflow requests, approvals, the old picker and checklist, project scope |
| `test_employee_portal.py`: 3 | Old stages, the deadline of an old task, the query for collaborators |
| `test_employee_queries.py`: 2 | Collaborators and General Work in the preview on the employee page |
| `test_auction_reviews.py`: 1 | House points against the old balance |
| `test_auction_flag_off.py`: 10 | Old tasks while houses are off |
| `test_auction_tracking.py`: 3, and the "old task" cases of two more | General Work, and an old task offered again after a restart |
| Dashboard: `allocations.test.ts`, `task-collection.test.ts`, `task-time-metrics.test.ts`, 1 in `adapters.test.ts` | Dividing old points, the old board, old task times |
| `e2e/chaos/`: `project-detail`, `project-readonly`, `projects-demand`, `task-time-precision` | The Projects & Tasks screens |
| `e2e/chaos/web-demand.spec.ts`: 1 | The project list in the portal's old task form |
| `e2e/web/task-delivery*.spec.ts`, `e2e/desktop/task-inbox.spec.ts` | Old points and auctions in the dashboard, the portal and the tracker |

The closing checklist of the full run (`scripts/quality_report.py`) asked for five of these tests. It now asks for the same promises about house tasks: nobody reads or changes the work of another house or company, and what is added to a task is saved once.

**Added or rewritten:**

| Test | What |
|---|---|
| `backend/tests/test_old_tracker_addresses.py` | Every address an installed tracker still calls, with houses on and off; time, meetings and screenshots go on |
| `backend/tests/test_auction_tasks.py`: 4 new cases | A comment or file on a house task is saved once and is in the answer |
| `backend/tests/test_removed_permissions.py` | Rights saved earlier for the old system do no harm |
| `backend/tests/test_task_attachment_storage.py` | The same four checks, on files of house tasks |
| `backend/tests/test_auction_tracking.py`, `test_auction_flag_off.py`, `test_metadata.py` | A task that is gone; no task at all while houses are off; the old tables have no model |
| `e2e/tools/test_old_task_removal.py` | The removal command and the last migration on PostgreSQL, and hours and pay before and after |
| `e2e/tools/test_code_change_figures.py` | The code of `main` and the new code read the same hours and pay from a company full of old tasks, and the new server leaves every old row alone |
| `e2e/tools/test_auction_houses_migrations.py` | The new code on a database whose old rows are still there |
| `e2e/web/auction-houses-off.spec.ts`, `e2e/desktop/auction-houses-off.spec.ts` | No tasks anywhere while houses are off; links of installed trackers still open |
| Dashboard: `notices.test.ts`, `employee-query-policy.test.ts`, `task-label.test.ts`, `admin-navigation.test.ts` | Names of old and deleted tasks, old links, no menu entry |
| Tracker: `houseTasksOnly.test.ts` | House tasks or "No task", nothing else |
| `e2e/desktop/edge-cases.spec.ts` | Opens every screen of the tracker, without the old Tasks screen, which is gone |
| `e2e/load`, `e2e/seed/seed_load.py` | The load test reads house tasks, with houses on |

Do not start the full run between 00:00 and 02:00 UTC. `test_daily_attendance_stops_stale_materialized_session_at_last_heartbeat` puts work of one and two hours ago into today's attendance, so in those hours it fails, on `main` too. The product is right; the test is unchanged.

## Commands

From the repository root. Every suite runs in full, because shared task,
tracking and notification code changed. Use a local or disposable database,
never the one in `backend/.env`. Check which database the backend suite uses
before starting it.

Backend type check. Over all of `app`:

```
cd backend
python -m mypy app
```

It reports no error in the auction house files. The rest are in older code: 538 on 30 Dec 2026, and 14 more that came with `main`'s
fingerprint pages.

Backend:

```
cd backend
python -m pytest
python -m alembic upgrade 20261230_000098:head --sql
```

The `alembic` line only prints the SQL. The migrations also have to be applied
to an empty local database, and taken back down on it.

Two people at the same moment, and the migrations up and down, on PostgreSQL. After `e2e/tools/setup.py` and with the local test cluster up
(`e2e/README.md`), this makes a database of its own on 127.0.0.1, migrates it and drops it at the end. In the backend
run above these two files are not collected, and without that database each of their tests skips itself:

```
cd e2e
node lib/contracts.ts --auction-houses-only
```

Dashboard and portal:

```
cd frontend/admin-dashboard
npm run test:auction-houses
npm run test:house-work
npm run test:employee-workspace
node --experimental-strip-types --test "src/**/*.test.ts"
npm run lint
npm run build
```

Tracker:

```
cd frontend/desktop-agent
npm test
npm run build
```

End to end (starts its own disposable database):

```
cd e2e
npm run e2e
```

In that run the auction-house specs skip themselves. The quality gate below runs
them. To run only them, build the tracker (`e2e/README.md`), then:

```
cd e2e
node lib/up.ts
node lib/houses.ts on
E2E_REUSE_STACK=1 npx playwright test web/auction-houses.spec.ts web/auction-houses-work.spec.ts web/auction-houses-points.spec.ts web/auction-houses-pages.spec.ts web/auction-houses-columns.spec.ts desktop/auction-houses.spec.ts desktop/auction-houses-screens.spec.ts
node lib/houses.ts off
E2E_REUSE_STACK=1 npx playwright test auction-houses-off
node lib/down.ts
```

Quality gate, last:

```
./scripts/test-khaliduo.ps1 -Suite all -Profile nightly -InstallTools
```

The backend tests run on one worker for each processor core, at most 14. On a computer with little free memory, set
`PYTEST_XDIST_AUTO_NUM_WORKERS=6` first. `KHALIDUO_E2E_PORT_OFFSET` moves the ports when the usual ones are taken.

Monitoring and permissions with auction houses on. These need the built website, not the development one:

```
cd e2e
E2E_WEB_MODE=production node lib/houses-demo.ts
E2E_WEB_MODE=production E2E_REUSE_STACK=1 npx playwright test web/cycle-review.spec.ts web/permissions.spec.ts
node lib/down.ts
```

The deploy, in a local Linux container (needs Docker):

```
bash e2e/deploy/rehearse.sh
```

An installed tracker of an earlier version against this server: `e2e/README.md`, last section.

## To check by hand, not yet verified

- **Windows notification click.** In an installed build, hide the tracker to the
  tray and assign the person a house task. The notification should appear within
  about 30 seconds; clicking it should open the tracker on that task. Repeat
  with the window minimised, from the Action Center, and in Arabic. Five notices
  at once should show three notifications and one summary.
- **Dashboard notifications page** with real house notices, and the bid
  comparison after an award and after a cancelled auction. These were not seen
  in a browser.
- **Tracker, M3, in an installed build:** the notices list and its unread marks, handing in with files, a
  reviewer opening screenshots, and an unsent bid with a file coming back after a restart. These were
  seen only in a preview with made-up data.
- **Screenshots and delivered files** opened by a named employee, and refused once their turn has passed,
  against a real server.
- **Keyboard and screen reader** on the share, hand-in and review screens.
- **Manage houses from the portal:** walked on 29 Dec 2026 in the local demo by an employee without a dashboard account:
  open, publish, close, award, accept, go back, sign out. Another house was not found, and `/attendance`, `/payroll` and
  `/people` asked for a sign-in. Still to do: on a phone, reading notices and downloading a file there.
- **Task requests:** walked on 29 Dec 2026: sent with a file from a locally built tracker, the file downloaded by the manager,
  declined with a reason, and the reason read in the tracker. Still to do in an installed tracker: choose a waiting request
  as "working on this now" with the timer running, then agree and decline it.
- **Accounts:** link and unlink an account, then sign in with it.
- **The guide** in both languages: open it from the board, the bid form and the tracker at its smallest size.
- **Bulk and split, M4, against a real server:** publish, bid, award, put the rest back in auction and accept a
  piece, on the dashboard, in the portal and in an installed tracker. The screens were seen only in a preview with
  made-up data.
