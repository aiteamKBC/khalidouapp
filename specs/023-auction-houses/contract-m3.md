# M3 contract: helpers, delivery, acceptance and tickets

Written by the lead before the parallel work. It adds to `contract-m1.md` and `contract-m2.md`, which
still hold unless this file says otherwise. Response shapes: `model/types.ts`. Request bodies:
`backend/app/schemas/auction_houses.py`. Tables: `backend/app/models/house_delivery.py`, and new columns
on `task_awards` (`bonus_percent`, `bonus_reason`, `creative`, `posted_at`, `posted_by_admin_id`) and
`task_point_entries` (`house_id`). Migration `20261229_000096`.

Everything here hangs on the **active award**. Reads and writes always filter by it, so work given to
someone else starts clean. No services file may import from a route, and no new file passes 700 lines.

## Exact points

One rule, `domain/auction_houses/points.py` on the server and `model/points.ts` on the screens, with
shared cases in `backend/tests/data/auction_points.json`:

- total = agreed points × (100 + bonus) / 100, rounded half up to the cent;
- a helper gets total × percent / 100, cut to the cent; the winner gets everything else.

No screen rounds a figure, and no other file does this arithmetic. Points are shown with up to two decimals
and no trailing zeros (16.5, not 17 or 16.50). 30% of 55 is 16.5 on the banner, the row, the offer, the notice
and in the ledger. A bonus is divided by the same percentages.

`Card.points` is the agreed total. `Card.mine.points` is what the reader would receive now (shares in
force only). A helper's card shows `mine`; so does the winner's when `helpers` > 0.

## Shares

States of a `task_award_shares` row: `waiting` → (`approval` →) `accepted`, or `declined`; `ended` when
replaced, taken back or dropped. A helper has at most one `accepted` row (in force) and one unsettled row
(`waiting`, `approval`, `declined`) beside it.

- Only the holder offers, only while the stage is `held` or `working` and `helpers.allowed` is on.
  `can.share` says so. Offering on an unsettled row ends it and adds a new one.
- An offer to a helper with a share in force leaves that share in force until they accept the new one; then
  the old row becomes `ended` in the same transaction. **Percent 0** asks such a helper to leave: accepting
  ends the old share and the new row at once. 0 for anyone else: 422 `SHARE_PERCENT`.
- An offer identical to the share in force, with no other change to `job`, is 422 `SHARE_SAME`.
- Room: for each helper take the larger of the share in force and the offer (a declined offer counts as
  nothing). The sum plus `helpers.keep_percent` may not pass 100: 422 `SHARES_TOO_LARGE`,
  `details.most`. People counted the same way may not pass `helpers.max_people`: 422
  `TOO_MANY_HELPERS`, `details.limit`.
- A helper is an active member of the house, never the holder: 422 `NOT_IN_HOUSE`.
- `helpers.must_accept` off: the row starts at `approval` or `accepted`, whichever comes next. Never for a
  change to a share in force that makes it smaller or asks them to leave: that always needs their answer.
- `helpers.manager_approves` on: an accepted offer waits at `approval` for a manager. A manager's own
  change never does.
- Taking back (`DELETE`): ends the unsettled row; the share in force stays. 404 `SHARE_NOT_FOUND`.
- Answering: `share_id` must be the caller's present `waiting` row, and for accepting `points` must equal the
  exact figure now: else 409 `OFFER_CHANGED`. After the work was handed in, moved or finished: the row
  is already `ended`, so 409 `OFFER_CHANGED` too.
- Any unsettled row blocks handing in (`waiting_for` has `shares`, 409 `SHARES_NOT_SETTLED`).
- From handing in on, `can.share` is false, also while tickets are being fixed. From the award until posting, a
  manager or admin can set the whole list with a reason (`can.edit_shares`): `PUT /tasks/{id}/shares`. It is
  in force at once, ends every other row, obeys the same room and membership rules, tells the holder
  and every helper affected with their exact points, and is logged. A manager who is the holder or one of the
  helpers cannot: 403 `OWN_WORK`. 409 `POINTS_POSTED` after posting.
- Other agreed points for the same holder (`assign`) move the shares, submissions, steps and
  tickets to the new award row, and tell every helper in force their new exact figure. Work given to
  someone else ends the shares and the live submission (`ended`) and tells the helpers.
- A helper does the work too: they open it in My work, select it in the tracker, tick the checklist, comment and
  attach. They cannot move the card, block, share, hand in or answer tickets. `helps_with`, `works_on` and
  `get_own_work` in `auction_scope.py` are the only definitions. It never counts against their open-task limit.
- `helpers.see_all_shares` off: every answer to a helper (`Shares`, `Offer`) holds only their own line and
  `hidden: true`, with the owner's `percent` and `points` left out (`owner` null). The server leaves the
  others out; the screen never receives them. The holder, acceptors and managers always see all.

| Route | Body | Data |
|---|---|---|
| GET `/shares/{task_id}` (employee) | | `ShareBoard`, holder only |
| POST `/shares/{task_id}/offers` | `ShareOffers` | `ShareBoard` |
| DELETE `/shares/{task_id}/offers/{employee_id}` | | `ShareBoard` |
| GET `/offers` | | `Offers` |
| POST `/offers/{task_id}/accept` | `AcceptShare` | `Offers` |
| POST `/offers/{task_id}/decline` | `DeclineShare` | `Offers` |
| PUT `/auction-houses/tasks/{task_id}/shares` (dashboard) | `SetShares` | `TaskDetail` |
| POST `/auction-houses/tasks/{task_id}/shares/{share_id}/decide` | `DecideShare` | `TaskDetail` |

An employee route is mounted on both `/employee-portal/auction-houses` and `/agent/auction-houses`.

## Handing in

POST `/tasks/{task_id}/hand-in`, multipart: `delivery` (JSON `HandIn`) and `files`. Holder only, stage `held` or
`working`. Answer `TaskDetail`.

- Refused in this order, and `waiting_for` lists the same: `TASK_BLOCKED`, `WAITING_FOR_DEPENDENCIES`,
  `TICKETS_OPEN` (a ticket still `open`; `fixed` is enough), `SHARES_NOT_SETTLED`. All 409.
- `acceptance.documentation`: `required` needs a note or a file (422 `FIELD_REQUIRED`, field
  `documentation`); `off` refuses both (422 `FIELD_HIDDEN`). `creativity.mode` `required` needs
  `creativity`; `off` refuses it. `acceptance.max_files`, `acceptance.max_file_mb` as for bids.
- Files are written under `delivery-files/` with a random name (`auction_files.store_private_file`, the
  bid helper made general), before the lock is taken, and removed when anything fails.
- Then: a new submission with the next revision, the card at the end of the first `submitted` column, the
  steps, activity `handed_in`, notice `house_review_waiting`.
- **Steps** are written at the first hand-in from `acceptance.steps`, then one last row with no person.
  Leave out the holder, helpers in force, and people no longer active. On a later hand-in,
  `acceptance.after_ticket` = `resume` keeps them; `restart` sets every step back to `waiting`.
- The present step is the first `waiting` one. Stage: `submitted` while no step is `accepted`, else `review`.

## Acceptance

Who may act on the present step: the named employee; the named dashboard account; on the last step, any
manager of the house or company admin. Never the holder or a helper, under any of their accounts: 403
`OWN_WORK`. Everyone else: 404 `REVIEW_NOT_FOUND`, so nothing can be probed.

The same routes for employees and for `/auction-houses`, one implementation:

| Route | Body | Data |
|---|---|---|
| GET `/reviews` | | `ReviewQueue` |
| GET `/reviews/{task_id}` | | `ReviewDetail` |
| POST `/reviews/{task_id}/accept` | `AcceptWork` | `Accepted` |
| POST `/reviews/{task_id}/tickets` | `OpenTicket` | `ReviewDetail` |
| POST `/reviews/{task_id}/tickets/{ticket_id}/reply` | `TicketReply` | `ReviewDetail` |
| GET `/reviews/{task_id}/screenshots?before=` | | `ReviewShots`, 24 a page, newest first |
| GET `/reviews/{task_id}/screenshots/{id}/thumbnail` and `/file` | | the picture |
| GET `/reviews/{task_id}/files/{file_id}` | | a file of the task |
| GET `/reviews/{task_id}/submissions/{submission_id}/files/{file_id}` | | a delivered file |
| GET `/tasks/{task_id}/submissions/{submission_id}/files/{file_id}` | | the same, for people on the task and managers |
| POST `/tasks/{task_id}/tickets/{ticket_id}/reply` (holder) | `TicketReply` | `TaskDetail` |
| POST `/auction-houses/tasks/{task_id}/skip-step` | `SkipStep` | `TaskDetail` |

- These open only while it is the reader's turn: a submission in `review`, or `returned` with the reader's step
  still the present one. After they accept, or once it is finished, it is 404 for them. Managers keep the
  whole history in `TaskDetail`.
- Accepting: `submission_id` must be the live one and `step_id` the present step, else 409 `DELIVERY_CHANGED`.
  Skipping checks `step_id` and opening a ticket checks `submission_id` the same way. A named step needs its own
  tickets closed and the last step needs every ticket closed: 409 `TICKETS_OPEN`. A named step only passes it on (bonus fields refused with 422 `NOT_LAST_STEP`).
- The last step posts, in one transaction with the task row locked: award `posted_at`, `posted_by_admin_id`,
  bonus and `creative`; submission `accepted`; one `task_point_entries` row per person with
  `house_id`, `entry_key = "award"` and the exact amount (nothing is written for an amount of 0); the card
  to the first `done` column; the checklist and tracker selection close with it. `posted_at` and the
  ledger's unique key both make a second posting impossible: 409 `POINTS_POSTED`.
- Bonus: `bonus.enabled` off or above `bonus.max_percent`: 422 `BONUS_TOO_LARGE`, `details.most`. No
  reason when `bonus.reason_required`: 422 `BONUS_REASON_REQUIRED`. `creativity.mode` `required` and
  `creative` false: 409 `CREATIVITY_REQUIRED` (open a ticket instead).
- Skipping: managers only, a named present step only, with a reason: 409 `LAST_STEP` for the last. Their
  tickets not closed pass to the manager who skipped (`opener_*`), who can then close them.
- `acceptance.show_time`: all seconds on this task for the holder and each helper, counted by the shared read model (`task_time`), nothing recomputed. `acceptance.show_screenshots`:
  rows with this `task_id`, one of those people, captured since the award, not deleted. Off: null, and the
  routes answer 404. Serving a picture reuses the existing protected file reading, never cached.

## Tickets

- Opened on the reader's own step, while the submission is in `review` or `returned`, when `tickets.enabled`:
  else 409 `TICKETS_OFF`. The first one returns the work: submission `returned`, card to the first `working`
  column. More may follow while it is returned.
- `open` → holder marks `fixed` → opener `close`, or `reopen` which returns the work again if it was handed
  in. The opener may close an `open` ticket too. Closing the last ticket of returned work does **not** hand
  it in: the holder does.
- Only the opener closes or reopens: 403 `NOT_YOUR_TICKET`. If the opener is no longer active, now
  works on the task, or no longer has a turn on it, a manager of the house may take the ticket over. The holder and the opener reply; nobody writes on a `closed` one (409
  `TICKET_CLOSED`). Other acceptors and managers read.
- A ticket's text never goes into the activity log or a notice. The title does.

## A bidder who can read bids (the owner's answer after M2)

`Comparison.viewer`, decided on the server from `admin.employee_id` and every account of that person:

- `bidder`: they have a bid on this task in any round, withdrawn included. They get only their own bid, and
  every `can` is false. 409 `OWN_BID` from award, close, extend, cancel, `assign` and `publish` on that
  task, from archiving it while its auction is live, and 404 for another bid's file. This stays after the auction ends.
- `may_bid`: the round allows managers to bid and this person is in its audience and has not bid. This holds
  in every state of the round, because a closed one can be reopened and a cancelled one published again.
  `bids` is empty and `can.award` false; `can.close`, `extend`, `cancel` stay.
  POST `/auction-houses/tasks/{task_id}/bids/read` writes `task_bid_readers` and answers `Comparison` as
  `reader`. From then on they are in no audience for this task: 409 `BIDS_READ` when they send a bid.
- Publishing stores `managers_may_bid` true only when no earlier round of the task had bids while it was
  false, because managers may have read those.
- `Card.auction.bid_count` for a `bidder` or `may_bid` reader is null when the house hides the count.
  The managers' activity entry with the winning points is not shown to a `bidder`.

## Notices

English and Arabic, as in M2. Kinds start with `house_`. The figure in a notice is the exact one.

| Kind | Rule | Opens |
|---|---|---|
| `house_share_offered` | `share_offered` | helper: the offer; managers: the task |
| `house_share_answered` | `share_answered` | holder: Share this work; managers: the task |
| `house_share_changed` | always, to the people affected: changed by a manager, new agreed points, work moved | the task |
| `house_review_waiting` | `review_waiting` | acceptor: the review; managers: the task |
| `house_ticket` | `ticket` (opened, reopened, closed) | holder and helpers: the task; acceptor: the review |
| `house_work_accepted` | `accepted` | the task |

`place` answers `offer` (an unanswered offer) first, then `review`, `work`, `auction`. On the dashboard,
`house_review_waiting` opens `/auction-houses/reviews?task={id}`, everything else as before.

- POST `/notices/seen` (`NoticesSeen`) on both employee prefixes. The screens call it with `task_id` whenever a
  task, offer, review or auction is opened, and on a clicked notice with `notice_id`.
- GET `/agent/auction-houses/notices/list?before=`: `HouseNotices`, 30 a page, newest first, read ones
  included, for this person's `house_` notices. The old `/notices` stays as it is for the monitor.

## Other answers

- `Shares`, `Delivery` and `can` are part of `TaskDetail` for the holder, helpers and managers. A helper gets the
  tickets, chain and submissions read-only. `permissions()` stays the one source of `can`.
- Holder and helpers edit, tick, attach and block only while the stage is `held` or `working`.
- `EMPLOYEE_ACTIVITY` gains `handed_in` (revision), `step_accepted` (), `ticket_opened`, `ticket_fixed`,
  `ticket_reopened`, `ticket_closed` (number, title), `shares_changed` (), `accepted` (total, bonus_percent).
  Share offers and answers are logged for managers only.
- GET `/points` (employee): `MyPoints` from entries with a `house_id` only. `pending` is the reader's exact
  part of work handed in and not accepted.
- `HouseList.summary.points_this_month`: points posted this month in the houses listed (company time zone).
- Finished work leaves the board and My work after `board.done_days` (from `posted_at`; empty means never).
  It is never deleted or archived.
- The old feature's balance now leaves out entries with a `house_id` (`task_delivery.py`); without the new
  feature there are none, so its answer is unchanged.

## Who writes what

| Agent | Files |
|---|---|
| A1 | New `services/auction_shares.py`, `auction_share_views.py`, `auction_points.py` (posting, `MyPoints`, month total), `auction_viewers.py` (bidder rule); changes to `auction_rounds.py`, `auction_bids.py`, `auction_round_common.py`, `auction_task_awards.py`, `auction_tasks.py`, `auction_task_views.py`, `auction_task_common.py`, `auction_houses.py`; new `api/v1/auction_shares.py`, `auction_rounds.py` route |
| A2 | New `services/auction_delivery.py`, `auction_reviews.py`, `auction_review_views.py`, `auction_tickets.py`; `auction_files.py`, `auction_task_notices.py`; new `api/v1/auction_reviews.py`; `auction_tracking.py`, `auction_focus.py` (helpers select, notice list, seen), `main`/router registration |
| B | Dashboard: `components/**`, `queries/**`, `api/{houses,tasks,reviews}.ts`, routes, navigation |
| C | `employee/**`, `kit/**` (adds only), `api/portalClient.ts`, desktop `src/ui/auctions/**`, `electron/services/auctionBridge.ts` and its IPC, portal shell |
| E | Backend tests, `tests/data/auction_points.json`, `points.test.ts` |

C also owns `review/**` and `kit/shares.tsx`: the review screen, chain, tickets and pennons are built once and
used on the dashboard too. Their props are fixed in the stub files; B imports them and changes neither. B writes
`api/reviews.ts` (`ReviewClient` over the admin token).

A1 owns the function signatures A2 needs and the reverse, fixed here:

- A1: `auction_shares.in_force(db, award_id) -> dict[UUID, int]`; `auction_shares.unsettled(db, award_id) -> bool`;
  `auction_shares.end_all(db, award)`; `auction_share_views.shares(db, task, award, *, viewer: Employee | None) -> dict`
  (`Shares`); `auction_points.payouts(award, helpers, bonus_percent=0) -> dict[UUID, Decimal]`;
  `auction_points.post(db, admin, task, house, award, *, bonus_percent, bonus_reason, creative) -> dict` (`Posted`);
  `auction_task_awards.active_award(db, task_id) -> TaskAward | None`.
- A2: `auction_delivery.delivery(db, task, award, values, *, viewer: Actor) -> dict` (`Delivery`);
  `auction_delivery.waiting_for(db, task, award, values) -> list[str]`; `auction_delivery.end_live(db, award)`;
  `auction_delivery.move_to_award(db, old, new)` for submissions, steps and tickets;
  `auction_reviews.waiting_count(db, actor) -> int`; `auction_reviews.may_review(db, actor, task_id) -> bool`.
