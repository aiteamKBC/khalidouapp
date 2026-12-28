# Final review of auction houses

Independent read of the backend on branch `wip/023-audit`, starting at commit 4057b2cf.
File names are under `backend/app`. `AV` is `services/auction_viewers.py`.

How it was checked: by reading the code, plus two small scripts on an in-memory SQLite database with made-up
people. The test suites were not run, before or after the fixes. Locks were checked by reading only, because
SQLite has no row locks.

## 1. Every place that can return bid data

Words used below:

- **Reader**: a manager or admin who cannot bid, or who chose to read the bids and gave up bidding.
- **May bid**: a manager who could still send a bid on this task.
- **Bidder**: a manager who bid on it, also when they withdrew.
- **Veiled**: a manager who may still bid on something from the same task or routine (`AV:190`).

The role follows the person, on every account linked to them (`AV:99`).

### Employees

| Place | Who gets what | Guard |
|---|---|---|
| GET `/auctions` | Own bid. Count of bidders where the house shows it. | `services/auction_bids.py:156` (own bids), `:166` (count) |
| GET `/auctions/{task}` | The same, plus the terms and own earlier versions. Open to the audience while the round is open, later only to people who bid. | `auction_bids.py:100`, `:318`; `auction_routine_views.py:286` filters by this person |
| Bulk and split figures in that answer | Own units, parts and result. | `auction_lot_bids.py:108`, `:139`, `:197` |
| GET `/auctions/{task}/bid/files/{file}` | A file of the own bid. | `auction_bids.py:453` |
| GET `/auctions/{task}/attachments/...` | Files the task had for bidders, not files added later by the winner. | `auction_bids.py:296` |
| Errors from sending a bid | Only about the sender. Never that somebody else bid. | `auction_bids.py:473`, `:529` |
| GET `/work`, `/tasks/{task}` | Own work only, with a fixed list of history entries. The award entry is not in it. Comments written during an auction are left out. | `auction_scope.py:147`; `auction_task_views.py:64`, `:427`, `:488` |
| GET `/points`, `/points/history` | Own points. | `auction_points.py:197`, `:247` |
| GET `/leaderboard`, `/statistics` | Monthly totals, only where the house shows them. No task is named. Bids of rounds still running are not counted. | `auction_performance_scope.py:90`; `auction_performance_data.py:284` |
| GET `/shares`, `/offers` | The holder and the people asked to help. | `auction_share_views.py:57`, `:137`, `:184` |
| GET `/reviews`, `/reviews/{task}` | A named acceptor sees the agreed points of the work, never a bid. | `auction_reviews.py:144`, `:177` |
| Notice that an auction ended | A loser hears that it ended without them. Not who won, nor for how much. | `auction_rounds.py:577` |

### Managers and admins

| Place | Reader | May bid or veiled | Bidder | Guard |
|---|---|---|---|---|
| GET `/tasks/{task}/bids` | All bids, and is written down as a reader | No bids; the count where the house shows it | Own bid only | `AV:245`, `:472`, `:581` |
| POST `/tasks/{task}/bids/read` | All bids | Gives up bidding, then sees them | 409 `OWN_BID` | `AV:347` |
| GET `/tasks/{task}/bids/{bid}/files/{file}` | Any | 404 | Own files | `AV:670` |
| Bid count on a card | Yes | Where the house shows it | Where the house shows it | `AV:379` |
| Points on the board, task, shares and delivery | Yes | Hidden | **Shown** (open point 1) | `auction_tasks.py:138`; `auction_task_views.py:212`, `:577` |
| Task history | Yes | No award entry, amounts empty | No award entry | `auction_task_views.py:601`, `:612`, `:642`; `AV:272` |
| Manager comments written during an auction | Yes | Own ones | Own ones | `auction_task_views.py:427`, `:605` |
| Pieces of a bulk or split task | With points | Without | Without | `auction_lot_views.py:176`, `AV:602` |
| Bids from before, on returned work | Yes, and written down as a reader before they are shown | None | None | `auction_failure.py:162`, `:181`, `:251` |
| Routine list and page | Yes | All amounts hidden. Order is by name and count, never by points | Shown | `auction_routine_views.py:166`, `:207` |
| Bid count of a routine version | Yes | Hidden while the round runs, unless the house shows it | The same | `auction_version_stats.py:158` |
| Form for the next version | Yes | Last points hidden | Shown | `auction_routine_form.py:69`, `:106` |
| Review queue and page | Yes | Amounts and their total hidden, cannot accept | Shown (open point 1) | `auction_review_views.py:80`, `:132`; `auction_reviews.py:283` |
| "Points this month" on a house | Yes | Leaves out hidden tasks, so the sum cannot be compared before and after | Shown | `auction_points.py:316` |
| Notices that name points | Yes | The same notice without points | With points | `AV:198`; `auction_task_notices.py:100`, `:170` |
| Leaderboard and statistics | Totals only | The same | The same | Decision in `contract-m7.md` |
| Audit log (admins only) | Yes | Amounts hidden | No amount in the award entry (**fixed**) | `api/v1/audit.py`, `AV:282` |
| Settings history, strikes and bans | No bid data | | | `auction_settings.py:267`, `auction_strike_views.py:132` |

### Other ways out

- Bid content is in no history entry, audit entry, notice or log line. History entries written in an auction
  hold the range, the closing time and counts. The award entry holds the winner's points.
- The minute job logs only the kind of an error. The upload helper logs a fixed sentence.
- There are no sockets and no live events in the backend. No export reads house bids or house points.
- Bid files are in their own table and folder. No task file query can list them. Bid files are sent with
  `no-store`.
- Bids are sorted by price only in a reader's answer.
- Choosing a winner needs the bids to be open: `AV:302` and `AV:312`, called after the lock.
- The old auction in projects uses other tables (`TaskBid`) and never reads `HouseBid`.

## 2. Every task query and its scope

### New code

| Query | Limited by |
|---|---|
| One task for a manager, read or write | Company, and house run by this account or admin (`auction_scope.py:109`, `:46`). Same 404 for "not yours" and "not there" |
| One task for its holder or a helper | Company and own work (`auction_scope.py:152`, `:160`) |
| Board and form | `get_managed_house`, then this house and company (`auction_tasks.py:123`, `:155`) |
| Employee work, count and menu | Own work (`auction_tasks.py:208`, `:216`, `:249`) |
| Auctions for employees | Company, member of the house, invited, or already bid (`auction_bids.py:100`; `auction_round_common.py:119`) |
| Reviews, their files and screenshots | Whoever's turn it is, never on own work (`auction_reviews.py:74`, `:127`, `:144`) |
| Dependencies | Houses this account runs, and one house (`auction_task_parts.py:337`, `:356`) |
| Pieces, routines, versions | Start from a task or routine already checked, with the company again (`auction_routines.py:57`, `auction_version_stats.py`) |
| Statistics and leaderboard | Company and the houses this reader may compare (`auction_performance_scope.py:75`, `:90`) |
| Tracker list and session | Own work that is held or being worked on (`auction_tracking.py:40`) |
| Names for sessions and screenshots | Company. Only for rows the old query already returned (`auction_labels.py:24`) |

### Old code, with the switch on

| Query | Can it return a house task? | Limited by |
|---|---|---|
| Task lists, details, comments, files, checklist and archive on the dashboard (`services/projects.py:246`, `api/v1/projects.py`) | No | Joined to the project. A house task has none, so the answer is 404 |
| Employee portal tasks (`api/v1/employee_portal.py:112`, `:208`) | No | Joined to the project |
| Tracker: change own task and checklist (`api/v1/agent.py:854`, `:963`, `:1006`, `:1053`) | No | `Task.house_id IS NULL` was added |
| Tracker task list (`services/projects.py:316`) | Yes, own work | Added from `tracker_tasks` |
| Project numbers (`services/project_queries.py`) | No | Joined to the project |
| Requests and approvals (`services/task_workflow.py:234`, `:323`) | No | Joined to the project |
| Deadline reminders (`services/task_workflow.py:674`) | No | Old stage names. House stages are `held`, `working` and so on |
| Points: old auctions, history, balance (`services/task_delivery.py`) | No | Joined to the project, or `house_id IS NULL` |
| Employee profile, "tasks" preview (`services/employee_queries.py:85`) | Yes | Company and rights over this employee. Shows name, stage and house, no points. Accepted in the plan |
| Employee list, "working on now" (`api/v1/employees.py`) | Name and house | Rights over the employee |
| Sessions, screenshots, timeline | Name and house | Old rights over the employee. The task filter accepts any house task of the company, but the rows stay those the manager may see |
| Meetings (`services/meetings.py:140`) | Own work | `auction_tracking.holds` |
| Time per task (`services/task_time.py`) | Yes | One employee and company, and the tasks the caller asked for |
| Reports, payroll, attendance and exports | No task names or points | They read time only |

## 3. Every changed old file with the switch off

`TASK_POINTS_ENABLED` is on. "Same" means the same answer as commit b4dfaad.

| File | With the switch off |
|---|---|
| `api/v1/agent.py` | Same. The new filter `house_id IS NULL` is true for every old task |
| `api/v1/audit.py` | Same when no house was ever used. Later, sealed amounts stay hidden (changed in this review) |
| `api/v1/employees.py`, `sessions.py`, `screenshots.py` | Same. The label helper returns nothing |
| `api/v1/teams.py` | Same. The General Work project is still made |
| `api/v1/router.py` | New addresses exist and answer 404. The two kinds of `/status` answer `enabled: false` |
| `core/config.py`, `main.py` | One new setting, off. The minute job does not start |
| `models/task.py` | New empty columns `house_id`, `house_column_id`. `project_id` may be empty, with a check that a task has a project or a house |
| `models/task_checklist_item.py`, `task_delivery.py`, `task_notification.py` | New empty columns and one index |
| `services/activity_timeline.py` | Same |
| `services/employee_queries.py`, `meetings.py`, `projects.py` | Same. The house part is behind the switch |
| `services/session_tracking.py` | Same for old tasks. A restart asks one more query only when the task has no project |
| `services/task_attachments.py` | Same. The cleaning of names was moved into helpers |
| `services/task_delivery.py` | Same. History and balance leave out house rows, and there are none |
| `services/task_workflow.py` | Same. Arabic text is added only to notices that have it |
| **`services/agent_ingestion.py`** | **Different, and not behind the switch.** See open point 2 |
| **`services/heartbeat_replay.py`** | **Different query, not behind the switch.** Reading it, the results are the same. See open point 2 |

After the switch was on and is off again:

- House tasks are in no old list, and no old route can change them.
- Open sessions on a house task keep running. An automatic restart goes on without a task, so no time is lost.
- Sessions and screenshots of house work stay, without the house name.
- House points are not in the old balance or history.
- Rounds stay as they are. They are closed when the switch is on again.
- House notices already sent are hidden from the old notice lists and take none of the 100 places.
- Teams and new days started while it was on may have no General Work project. An own task without a project makes it again.

## 4. Rights, points and locks

- **Giving work to yourself**: refused for new work, assigning and the rest (`auction_task_awards.py:66`,
  `auction_tasks.py:467`, `:505`, `auction_rest.py:154`). Awarding needs somebody who did not bid (`AV:302`).
- **Accepting your own work**: refused for the holder and for helpers, before and after the lock
  (`auction_reviews.py:127`, `:177`), and once more when the points are written (`auction_points.py`, `post`).
  Skipping a step, changing shares and taking work back are refused too.
- **Your own strikes and ban**: refused (`auction_strikes.py:97`). Only admins cancel and lift.
- **Points posted twice**: not possible by three guards. The task is locked and read again, `posted_at` has to be
  empty, and the ledger allows one row for each task and person. The accept request also names the delivery and the
  step, so a second press or a retry gets 409.
- **Two bids**: one row for each round and person, in the database.
- **Exact points**: `Decimal` in requests, sums and columns. Cents left over from shares go to the holder.
  Requests refuse zero, negative numbers, "not a number" and more than two decimals.
- **Lock order**: the family of tasks in order of id, then the task, the house, the routine. Every write reads its
  facts again after the lock (`auction_scope.py:169`, `auction_reviews.py:211`, `auction_bids.py:139`,
  `auction_lots.py:192`). The minute job skips rows that are locked.
- **Not touched by the feature**: attendance, payroll, accrual, idle, clock and screenshot capture. Only the
  payroll time zone is read. Sessions change in which task they name.

## 5. Found and fixed

| Severity | What | Commit |
|---|---|---|
| Medium | An admin who bid on a task and lost could read the winner and the winning points in the audit log. `contract-m3.md` hides that entry. The same was open to an admin who may still bid, in some states, and to every such admin while the switch is off. Seen in a script before the fix, gone after it. | 5172c757 |
| Low | A manager who had bid could change the deadline of the live auction by editing the task. Extending or closing it was already refused. Now 409 `OWN_BID`. Other managers can still do it. Checked with a script. | 77a9d176 |

The audit entry still says who won. The board shows that to every manager as well.

## 6. What is left

1. **Decided by the owner (27 Dec 2026). A manager who bid and lost sees the winner's points** on the card, the
   task, the shares and the review. It stays so. Only the history and the audit log keep the entry closed.
2. **Not from this feature. Commit dc4c53bb** (how long the server waits for a busy tracker) is a colleague's change
   that is already on `main`; this branch only started after it.
3. **Fixed on 28 Dec 2026. A manager account without a linked employee.** An account that shares its email with an
   employee but is not linked to them is refused on every dashboard route of the houses (`api/auction_deps.py`, 409
   `ACCOUNT_NOT_LINKED`). Until it is linked, that person cannot bid, be given work or have a share in houses the
   account could run (`services/auction_accounts.py`). The settings list every unlinked account, and "Managers may
   bid" cannot be turned on while a manager of the house is unlinked. Not detectable: a person whose two records
   have different emails.
4. **Fixed on 28 Dec 2026. Returned work that is not published again.** Where managers may bid, its old price and
   bids are closed to every manager who could bid on it later. Opening them ends that manager's chance to bid
   (`services/auction_returned_work.py`).
5. **Fixed on 28 Dec 2026. A manager who holds or helps on work** cannot change its deadline, metrics or rules
   (403 `OWN_WORK`). Another manager or an admin can, with a written reason that stays in the history.
6. **Fixed on 28 Dec 2026. Comments.** Comments of managers written during an auction, or after work came back and
   before somebody has it again, are kept from the people on the work, unless the manager shows them
   (`services/auction_comments.py`).
7. **Fixed on 28 Dec 2026. Bids for each person in the statistics** are null for colleagues. Managers, admins and
   the person read them.
8. **Fixed on 28 Dec 2026. Old notices after switching off** are hidden from the old lists and take no places.
9. **Not checked here.** The test suites, real locks on PostgreSQL, and the frontends. The tests for the two fixes
   were added on 28 Dec 2026 in `test_auction_bidder_managers.py`: the audit log entry, and the deadline of a live
   auction.

## 7. Added after this review: house managers from the employees

Not covered by the review above. A house manager without a dashboard account opens the house screens with the portal
sign-in. What limits it:

- The portal sign-in is accepted only by the routes of `api/auction_deps.py`, all under `/api/v1/auction-houses`,
  and only for somebody who manages at least one house and has no dashboard account.
- Behind it stands an internal account with the status `house_manager` and no usable password. Every other dashboard
  route and list asks for the status `active`.
- It is never a company admin: `auction_scope.is_house_admin` is false for it, whatever its role.
- It is always linked to its employee, so the rules on own bids and own work apply directly.
