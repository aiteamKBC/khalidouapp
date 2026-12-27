# Final test run: the running list

The owner decided on 27 Dec 2026 that no test is run during the milestones.
After the last milestone, when the owner asks, every suite below is run and what
fails is fixed. Until then this file lists every test file the feature adds or
changes. Update it in the same commit as the test.

State: **nothing on this list has been run.**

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

No end-to-end test covers this feature yet. The existing end-to-end suite still
has to pass, with the feature off.

## Commands

From the repository root. Every suite runs in full, because shared task,
tracking and notification code changed. Use a local or disposable database,
never the one in `backend/.env`. Check which database the backend suite uses
before starting it.

Backend type check. **The backend was not type-checked in M4** (no type checker was installed), so it must be at the
final run, over all of `app`. Install the version the project pins, if any, before running it:

```
cd backend
python -m mypy app
```

Backend:

```
cd backend
python -m pytest
python -m alembic upgrade 20261220_000093:head --sql
```

The `alembic` line only prints the SQL. The migrations also have to be applied
to an empty local database, and taken back down on it.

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

Quality gate, last:

```
./scripts/test-khaliduo.ps1 -Suite all -Profile quick -InstallTools
```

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
- **Two managers at the same moment, M4, on PostgreSQL.** The backend tests run on SQLite, so they only send
  the second request after the first one ended. On a disposable PostgreSQL database, send together: two awards
  of the same quantity, two awards of the same part, "back in auction" with "give to a person" for the same
  units, and the acceptance of the last two pieces of one task. Units and parts must be given out once, no request
  may hang, and the task above must end as done.
- **Two managers publish the next version at the same moment, M5, on PostgreSQL.** The backend tests send the
  second request after the first one ended. On a disposable PostgreSQL database, send version 2 twice together:
  one succeeds, the other answers `VERSION_EXISTS`, no task is left over and no request hangs.
- **Strikes and bans at the same moment, M6, on PostgreSQL.** On a disposable PostgreSQL database, send together: two
  strikes for a person who has two (one ban, three strikes, the other request is refused); the third strike with a bid
  of that person, and with an award to them; and taking work back with its last acceptance. Each pair must end as if
  one had come after the other, and no request may hang.
- **Month edges, M7, on PostgreSQL.** The backend tests run on SQLite, which stores times without a zone. On a
  disposable PostgreSQL database, points posted just before and just after midnight at the end of a month, where the
  company is, must fall in the right month on the leaderboard, in the statistics and in "My points".
- **Bulk and split, M4, against a real server:** publish, bid, award, put the rest back in auction and accept a
  piece, on the dashboard, in the portal and in an installed tracker. The screens were seen only in a preview with
  made-up data.
