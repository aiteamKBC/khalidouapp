# The migration stall of 30 December 2026, and what a blocked migration does in production

## What happened

- **Where:** the first run of the quality gate, step `postgres-contract` (13:20:19 to 13:32:03), test
  `test_auction_migrations_go_down_step_by_step_and_up_again`.
- **Which migration:** none. 094 to 102 had gone up, down one by one and up again. The recorded position is the test's own
  clean-up: `DROP DATABASE IF EXISTS "khaliduo_time_test_…" WITH (FORCE)`.
- **How long:** about 3 min 40 s. This is worked out, not measured: the tests before it took about 320 s and its own work
  takes 70 to 80 s, which leaves about 220 of the 300 s that one test may take.
- **How it ended:** the 300 s limit ended the test process and the gate stopped there. The next `DROP DATABASE` went through.
- **What the database was doing:** not captured. The next start of the test stack had emptied its log. The gate now keeps
  `postgres.log` with each report.

## The cause

**Most likely the disk of the test computer.** Before `DROP DATABASE` removes anything, PostgreSQL makes a checkpoint: every
file made since the last one has to be safely on the disk. Every test database is a copy of a template, so there are
thousands. The test database is on `E:`, a spinning disk, where one safe write took about 20 ms.

- Seen live while repeating the test: `DROP` waiting for `CheckpointStart`, the checkpointer in `DataFileSync`, no lock
  waited for, 6,727 files in that checkpoint.
- Making five databases and dropping one: 74.6 s and 31.4 s with safe writes, 1.6 s and 1.6 s without.

It is not proven for that one run, because its log is gone. Two other causes give the same picture, and are not ruled out
for it: another program holding files of the database open (10.7 s for each file, in a trial), and one connection to the
server that is frozen (waits as long as that lasts).

**Changed:** the test database no longer waits for the disk (`fsync=off`). It is thrown away after each run, and on Linux it
was in memory already. The 300 s limit is as it was.

**Ruled out**

| Suspect | Why not |
|---|---|
| A migration waiting for a lock | The process was in `DROP DATABASE`, and all migrations were done. That statement had a database of its own |
| A test worker, the API or the load test | This step runs in one process. The API uses another database. The load test comes later |
| Two migration runs at once | The test starts them one after the other and waits for each |
| A long backfill | None of the nine changes a row |
| An index on a large table without `CONCURRENTLY` | There are two on tables that exist already (`tasks`, `task_point_entries`): well under a second, below |
| The two tests that failed before it | The same run was repeated with both failing: no stall |

After that the test ran 12 more times on its own and four times in the whole PostgreSQL suite, always within its limit.

## A migration while somebody else uses the table

From main's latest migration that day (`20261220_000093`; the two that came after it only make tables of their own), with 5,000 tasks, 15,000 checklist items, 10,000 comments, 40,000 notices, 10,000 point
entries and 300 employees, and a second connection with an open transaction. **Before this change every "waits" had no end.**

| The other transaction has | read it | written to it |
|---|---|---|
| `tasks`, `task_checklist_items`, `task_notifications`, `task_point_entries`, `task_comments` | waits | waits |
| `admin_users` | waits | waits |
| `employees`, `teams`, `companies` | does not wait | waits |
| `work_sessions`, `screenshots` (read only tried) | does not wait | not touched by the nine |

Once the other transaction ended, the upgrade finished within 2 seconds each time.

## The nine migrations and the running API

They run in **one transaction**, so a lock taken by the first is held until the last is done. "Stops everything" is an
`ACCESS EXCLUSIVE` lock: nobody reads or writes that table meanwhile. "Stops writing" is `SHARE ROW EXCLUSIVE`.

| Migration | Existing tables it locks | Time, sizes above | Ten times those sizes |
|---|---|---|---|
| 094 | stops everything on `tasks`; stops writing to `employees`, `admin_users`, `teams`, `companies` | 270 ms | 415 ms |
| 095 | stops everything on `task_checklist_items`, `task_notifications` | 163 ms | 252 ms |
| 096 | stops everything on `task_point_entries` | 265 ms | 356 ms |
| 097, 098, 099, 102 | nothing more: only tables of this feature | 42 to 95 ms each | 44 to 340 ms each |
| 100 | stops everything on `task_comments` | 1 ms | 2 ms |
| 101 | stops everything on `admin_users` | 2 ms | 2 ms |
| all nine | all of these, until the end | **1.3 s** | **1.8 s** |

**The sizes are assumed.** Nothing was read from the production database. To compare, run there (it only reads):

```sql
SELECT relname, n_live_tup FROM pg_stat_user_tables
WHERE relname IN ('tasks','task_checklist_items','task_comments','task_notifications','task_point_entries',
                  'admin_users','employees','teams','companies') ORDER BY 2 DESC;
```

The deploy script stops the API before it migrates, so in a normal deploy no request waits for these locks.

## Can the old code run on a partly upgraded database?

**Yes, at every one of the nine.** The structure of the database was compared before and after each migration, for every
table that `main` has. Nothing is removed, renamed or given another type, and nothing `main` writes is refused.

| Migration | In tables that exist | Only adds? |
|---|---|---|
| 094 | `tasks`: two columns that may be empty, an index, a link to houses. **`tasks.project_id` may now be empty**, with a rule that a task has a project or a house | No: one rule is relaxed |
| 095 | `task_checklist_items`: one column that may be empty. `task_notifications`: two | Yes |
| 096 | `task_point_entries`: one column that may be empty, an index | Yes |
| 097, 098, 099, 102 | nothing | Yes |
| 100 | `task_comments`: one column that fills itself in | Yes |
| 101 | `admin_users`: one column that fills itself in | Yes |

**Why 094 is safe.** The old code always writes a project, so the new rule never refuses it. A task without a project can only
be made by the new code with the feature switched on, which cannot have happened when a migration has just failed. **After the
feature has been used, going back to older code is another matter:** see "turn it off" in `switch-on.md`, and leave the code.

Also tried: `main`'s code (`897ac5f6`) on a database at each of the nine, with 441 page reads as an admin, an employee and a
tracker, and a project, a task, checklist items, a comment and a tracked session written. All 458 answers were the same as before.

## A limit on the wait

`backend/alembic/env.py` now waits at most 5 seconds for a table (`MIGRATION_LOCK_TIMEOUT` changes that). It holds for every
migration of Khaliduo from now on, not only these nine. It limits waiting, not working. When it runs out, nothing at all has
changed, and the upgrade can be run again. Tested with a reader on `tasks` and on `admin_users`.

**What the deploy does then.** It tries three times, with pauses of 2, 4 and 6 seconds, so another connection has roughly half
a minute to finish. If the third fails, the deploy stops with an error and starts the API again.

**It used to start it on the new code.** The recovery put back the old Python packages, but not the old code. Tried locally:
signing in failed with error 500, for the dashboard and for employees (`column admin_users.keeps_own_sign_in does not exist`),
while `/api/v1/health/db` still said "ready". Now, whatever fails before the migrations are done:

1. the database is left at the revision where it stopped, never downgraded;
2. that revision, the migration that failed and the place of its log are printed;
3. the old packages and the old code are put back, and the API is started and checked;
4. the deploy ends with an error.

If the old code cannot be put back, because a file was changed on the server by hand, the API is not started and the health
timer stays off: within a minute it would start the API on the wrong code.

`deploy-production.ps1` holds the script, and the GitHub workflow runs that same text, so both behave the same.

**All nine run in one transaction.** When one fails, those before it in the same upgrade are undone too: the database stays
at the revision of before the deploy, not half-way. Half-way is only possible when somebody ran some of them earlier by hand.

`bash e2e/deploy/rehearse.sh` runs the real script on an invented server in a local Linux container: 098 failing, the same on
a database at 097, a table kept open, and then the repaired deploy to the end. systemd is a stand-in there; Git, Python,
PostgreSQL, the packages, the website build and the script are real.
