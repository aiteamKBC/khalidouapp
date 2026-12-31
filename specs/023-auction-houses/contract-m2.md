# M2 contract: auctions and sealed bids

Written by the lead before the parallel work. It adds to `contract-m1.md`, which still holds unless
this file says otherwise. Response shapes: `model/types.ts`. Request bodies:
`backend/app/schemas/auction_houses.py`. Tables: `backend/app/models/house_auction.py`.

## The sealed rule

An employee answer may contain that employee's own bid and the number of bidders, nothing else that
comes from a bid. So:

- `house_bids` and `house_bid_files` are read in two modules only: `services/auction_bids.py` (the
  employee side; every query on a bid's content filters by `employee_id` of the caller, the only
  other read is a count) and `services/auction_rounds.py` (managers; every function starts with
  `get_managed_task` or runs in the minute job).
- Answers are built field by field, never by removing fields from a manager's answer.
- `bidder_count` counts the bids that were not withdrawn. Null when `auction.show_bidder_count` is off.
- An error on the employee side never says who bid, how much, or that someone else bid.
- A loser is told that the auction ended without them; never who won or for how much.
- Bid content never goes into `task_activity`, the audit log, a notification or a log line. "A bid was
  received" is not logged with a name either; managers read bids in the comparison only.
- The manager's activity entries about a round are not in `EMPLOYEE_ACTIVITY`.

## Round

`task_auctions.state`: `open` -> `closed` -> `awarded`, or `cancelled` from the first two. One live
round (`open` or `closed`) per task. The task's stage is `auction` with no holder while a round is live, and
also after a cancellation, until it is published again, assigned or archived.

`closes_at` decides, not `state`: a round whose time has passed is shown and treated as `closed`
everywhere, even before the minute job has written it.

The round keeps two things as they were when it was published. `deadline` is what bidders see for ever,
so an award that moves the task to the winner's date tells a loser nothing; a manager's own edit during
a live round updates it. `managers_may_bid` is the house's rule at that moment: when it is off, house
managers and company admins who are also employees are not in the audience, because they can read bids.

Comments managers write on a task while a round is live are never shown to the person who wins it.

## Dashboard routes, prefix `/auction-houses`

| Route | Body | Data |
|---|---|---|
| POST `/{house_id}/tasks` | **now multipart**: `task` (JSON `HouseTaskCreate`) and `files` (0 to 20) | `TaskDetail` (201) |
| POST `/tasks/{task_id}/publish` | `AuctionTerms` | `TaskDetail` |
| GET `/tasks/{task_id}/bids` | | `Comparison`: the live round, or the latest one. 404 `AUCTION_NOT_FOUND` when never published |
| GET `/tasks/{task_id}/bids/{bid_id}/files/{file_id}` | | the file |
| POST `/tasks/{task_id}/auction/close` | | `Comparison` |
| POST `/tasks/{task_id}/auction/extend` | `ExtendAuction` | `Comparison`. Reopens a closed round |
| POST `/tasks/{task_id}/auction/cancel` | `CancelAuction` | `TaskDetail` |
| POST `/tasks/{task_id}/award` | `AwardBid` | `TaskDetail` |

## Employee routes, both prefixes, one implementation

| Route | Body | Data |
|---|---|---|
| GET `/auctions` | | `Auctions` |
| GET `/auctions/{task_id}` | | `AuctionDetail` |
| POST `/auctions/{task_id}/bid` | multipart: `bid` (JSON `SendBid`) and `files` | `AuctionDetail` |
| POST `/auctions/{task_id}/withdraw` | | `AuctionDetail` |
| GET `/auctions/{task_id}/attachments/{attachment_id}/file` | | a file of the task |
| GET `/auctions/{task_id}/bid/files/{file_id}` | | a file of the caller's own bid |
| GET `/place/{task_id}` | | `Place`, never an error: `view` is null when the person can see it nowhere |

Who may open an auction: while it is open, everyone in its audience; after that, only a person who bid
in that round. Anyone else gets 404 `AUCTION_NOT_FOUND`. The latest round they may see is the one shown.

Audience: `house` is everyone who takes part (`house_members`); `teams` are active members of the chosen
teams **who also take part in the house**; `people` likewise.

`Place`: `work` when they hold the task; else `auction` when they may open it; else null.

## Rules the server applies

- Creating: exactly one of `assignment` and `auction`. With `assignment` everything is as in M1.
- `task_form.attachments` = `required`: refused with 422 `FIELD_REQUIRED`, `details.field =
  "attachments"`, when creating without a file, publishing or assigning a task that has none. Changing only
  the points of the person who already has the work does not ask. `off` with files: 422 `FIELD_HIDDEN`.
  All form rules (`_check_form`) are also checked against the saved task when an existing task is published.
- `points.use_minimum` / `use_maximum` on: that number is required (422 `FIELD_REQUIRED`, field
  `min_points` / `max_points`). Off: refused if sent (422 `FIELD_HIDDEN`). `points.precision` applies.
- `length_hours`, `negotiable`, `audience` left out: taken from `auction.length_hours`,
  `deadline.negotiable`, `auction.audience`. `negotiable` is stored false when the task has no deadline.
- `teams` or `people` with an empty list, or one that is outside the house: 422 `AUDIENCE_NOT_IN_HOUSE`.
- Publishing: 409 `HOUSE_ARCHIVED`, `TASK_HAS_HOLDER`, `AUCTION_LIVE`, `TASK_FINISHED`.
- Assigning or archiving while a round is live: assigning is 409 `AUCTION_LIVE` ("cancel it or choose a
  bid first"); archiving cancels the round and tells its bidders.
- Bidding: 409 `AUCTION_CLOSED`, `ALREADY_BID`, `BID_WITHDRAWN` (a bid withdrawn in **any** round of
  this task); 422 `BID_TOO_LOW`, `BID_TOO_HIGH` (with `details.limit`), `POINTS_PRECISION`,
  `DEADLINE_NOT_NEGOTIABLE`, `DEADLINE_REASON_REQUIRED` (a proposed date that differs from the task's
  needs why), `FIELD_REQUIRED`, `FIELD_HIDDEN`, `TOO_MANY_FILES`, 413 `ATTACHMENT_TOO_LARGE`. A proposed date before today:
  422 `DEADLINE_PAST`.
- `bid_form.deadline` applies only when the round is negotiable.
- Withdrawing: only while open, 409 `WITHDRAWAL_OFF` when the rule is off. `NOT_BID` when there is no sent bid.
- Closing early sets `closes_at` to now. Extending needs a time later than now and than the present
  `closes_at`, at most 720 hours ahead (422 `CLOSING_TIME`); it clears `reminded_at`.
- Awarding: 409 `AUCTION_STILL_OPEN`; 409 `BID_NOT_AVAILABLE` when it is not `sent`; 409 `NOT_IN_HOUSE` when
  they left; `CHOICE_REASON_REQUIRED` (409) when a lower standing bid exists and `award.reason_for_non_lowest` is
  on; `OPEN_TASK_LIMIT` / `LIMIT_REASON_REQUIRED` exactly as in M1 (`_check_person`). When both reasons are
  missing the first refusal carries `details.also_needs`. On success, in one transaction: the bid is
  `won`, the other `sent` bids `lost`, the round `awarded`, a `task_awards` row with `source = "bid"`,
  the task moves to `held`, and a proposed deadline becomes the task's deadline.
- Every one of these writes locks the task row first (`get_managed_task(lock=True)`, or the same lock on
  the employee side), so a bid and a close or an award can never cross.
- Other codes: `AUCTION_ENDED`, `BID_NOT_SAVED` (503, nothing was kept), `EMPTY_ATTACHMENT`.
- Audit log and task activity: `published`, `auction_closed`, `auction_extended`, `auction_cancelled`,
  `awarded`. Points of the winner may be in the managers' entry; other bids never.

## Minute job

`auction_rounds.run_due(db)`, called every minute from `app/main.py` while the flag is on. It takes due
rounds with `FOR UPDATE SKIP LOCKED` in small batches and commits each, because production runs several
processes. It does two things: turns due rounds `closed` and tells `notifications.auction_closed`; and
`auction.close_reminder_hours` before closing tells `notifications.auction_closing` once
(`reminded_at`), skipping people who already bid or withdrew. A rule of "no reminder" sends none. A round shorter than
the reminder time is not reminded at all, because its opening notice is that recent.

## Notifications

English and Arabic are stored together (`tell(..., title=(en, ar), ...)`); a feed item carries
`title_ar` and `message_ar` when it has them, and the screen shows the language it is in at that moment.

| Kind | Rule | Opens |
|---|---|---|
| `house_auction_opened`, `house_auction_closing` | `auction_opened`, `auction_closing` | the auction |
| `house_auction_closed` | `auction_closed` | managers: the comparison |
| `house_auction_cancelled` | everyone with a sent bid, under `result` | the auction |
| `house_bid_won`, `house_bid_lost` | `result` (entrants); managers get a summary | winner: the task; others: the auction |

A bidder role is written in bulk, not one query per person. The `dedupe_key` holds the round's id.
Withdrawn bidders get no result.

**A click opens the task itself.** The host passes the task id into `EmployeeAuctions` as
`open: {taskId: string, at: number} | null` (`at` makes the same task open again). The screen asks
`client.place(taskId)` and shows the work panel, the auction, or a short "This is no longer
available to you" notice. Dashboard: `/auction-houses/{house}?task={id}`; a closed auction opens its comparison.

## Tracker: the last task

- The task stays selected across pause and resume while the tracker stays open on the same day.
- After a restart, or on a new day, nothing is selected. `focus.last_task` is offered as one button,
  "Continue on <task>". Only a click selects it. The server's own restart on a new day also starts with none.

## Labels in monitoring (flag on)

Labelled routes: `/employees-overview`, `/screenshots`, the previews and both timelines. `/sessions` and
`/screenshots` accept a house task in `task_id`.

A session or screenshot on a house task carries `task_name` and `house_name`; with no task, `task_name`
is "No task". Timeline intervals use `task_name` and `project_name` (the house). With the flag off the
fields are absent and every screen shows what it shows today.

## Who writes what

| Agent | Files |
|---|---|
| A | `services/auction_rounds.py`, `services/auction_bids.py`, `api/v1/auction_rounds.py`, `api/v1/auction_tasks.py`, `services/auction_tasks.py`, `auction_task_*.py`, `auction_houses.py` (counts), `main.py` (job) |
| B | `features/auction-houses/components/**`, `queries/**`, `api/{houses,tasks,http}.ts`, dashboard routes, admin notifications |
| C | `features/auction-houses/employee/**`, `api/portalClient.ts`, `kit/**` (adds only), desktop `src/ui/auctions/**`, `electron/services/auctionBridge.ts` and its IPC |
| D | desktop `electron/main.ts` (task memory, notices, click), `App.tsx`, `TrackerCards.tsx`; portal shell and notifications; labels on the monitoring screens |
| E | backend tests |
