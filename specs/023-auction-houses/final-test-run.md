# Final test run: the running list

The owner decided on 27 Dec 2026 that no test is run during the milestones.
After the last milestone, when the owner asks, every suite below is run and what
fails is fixed. Until then this file lists every test file the feature adds or
changes. Update it in the same commit as the test.

State: **nothing on this list has been run.**

## Test files

| File | Milestone | |
|---|---|---|
| `backend/tests/auction_world.py` | M2 | new, shared helpers, holds no tests |
| `backend/tests/test_auction_houses.py` | M1, M2 | new |
| `backend/tests/test_auction_settings.py` | M1 | new |
| `backend/tests/test_auction_tasks.py` | M1, M2 | new |
| `backend/tests/test_auction_scope.py` | M1, M2 | new |
| `backend/tests/test_auction_tracking.py` | M1, M2 | new |
| `backend/tests/test_auction_flag_off.py` | M2 | new |
| `backend/tests/test_auction_rounds.py` | M2 | new |
| `backend/tests/test_auction_bids.py` | M2 | new |
| `backend/tests/test_auction_sealed.py` | M2 | new |
| `backend/tests/test_auction_clock.py` | M2 | new |
| `backend/tests/test_agent_ingestion.py` | M1 | existing, changed |
| `backend/tests/test_session_tracking.py` | M1 | existing, changed |
| `frontend/admin-dashboard/src/features/auction-houses/auction-houses.test.ts` | M1, M2 | new |
| `frontend/admin-dashboard/src/features/auction-houses/settings.test.ts` | M1 | new |
| `frontend/admin-dashboard/src/features/auction-houses/work.test.ts` | M1, M2 | new |
| `frontend/admin-dashboard/src/features/auction-houses/activity.test.ts` | M1 | new |
| `frontend/admin-dashboard/src/features/auction-houses/errors.test.ts` | M1 | new |
| `frontend/admin-dashboard/src/features/auction-houses/auctions.test.ts` | M2 | new |
| `frontend/admin-dashboard/src/features/auction-houses/auction-terms.test.ts` | M2 | new |
| `frontend/admin-dashboard/src/features/auction-houses/compare.test.ts` | M2 | new |
| `frontend/admin-dashboard/src/lib/task-label.test.ts` | M2 | new |
| `frontend/admin-dashboard/src/lib/admin-navigation.test.ts` | M1 | existing, changed |
| `frontend/admin-dashboard/src/components/employee-workspace/adapters.test.ts` | M2 | existing, changed |
| `frontend/desktop-agent/tests/auctionBridge.test.ts` | M1, M2 | new |
| `frontend/desktop-agent/tests/taskMemory.test.ts` | M2 | new |
| `frontend/desktop-agent/tests/houseNotices.test.ts` | M2 | new |
| `frontend/desktop-agent/tests/continueTask.test.ts` | M2 | new |

No end-to-end test covers this feature yet. The existing end-to-end suite still
has to pass, with the feature off.

## Commands

From the repository root. Every suite runs in full, because shared task,
tracking and notification code changed. Use a local or disposable database,
never the one in `backend/.env`. Check which database the backend suite uses
before starting it.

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
