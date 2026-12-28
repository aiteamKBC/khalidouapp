# Contract M4: bulk and split tasks

Adds to contract-m1.md, m2 and m3; where they differ, this one wins. Response shapes: `model/types.ts`. Request
shapes: `backend/app/schemas/auction_houses.py`. Sums: `domain/auction_houses/lots.py` and `model/lots.ts`, one
rule in two languages sharing `backend/tests/data/auction_lots.json`. Nobody writes these sums again elsewhere.

## The model

- **A piece is an ordinary house task.** Every awarded quantity, every awarded part and every lot put back in auction
  is a new row in `tasks` with a `task_lots` row. Delivery, acceptance, helpers, tracking and points need no change
  and must not learn about pieces. `tasks` itself has no new column. No `task_lots` row: an ordinary task.
- `task_lots.kind`: `bulk` (units on offer), `split` (in parts), `single` (a person's piece, or a part back in
  auction as its own task). `from_task_id`: the task it was cut from, one level up. `part_id`: which part.
- `settled_at`: every unit or part was decided, so its pieces carry the work. A settled task is on no board and in
  no house count, cannot be edited, assigned or published, and stays readable. Its stage is `auction` until no
  active piece below it is unfinished, then `done`, so a task that depends on it waits for all its pieces.
- A split task won **whole** is not cut: the task itself is held, by the ordinary `award`. Its parts stay as a list.
- Units left = `units` − `dropped_units` − the units of tasks cut from it (archived ones included: they were
  decided). A part is decided when a task has its `part_id` or it has `dropped_at`.
- Terms belong to the round (`task_auctions`: `kind`, `units`, `least_units`, `most_units`, `whole_bids`; parts in
  `auction_parts`). Bulk: `min_points` and `max_points` are for one unit. Split: both null, each part has its own.
- Nothing about a bulk or split task changes the rules of M2 and M3 on sealed bids, readers and bidders.

## Publishing

`AuctionTerms` with `bulk` or `parts`, in `HouseTaskCreate.auction` and in `POST /tasks/{id}/publish`.

- `bulk.allowed` / `split.allowed` off: 409 `KIND_OFF`. Terms replace those of an earlier round. Publishing again
  after a cancelled round is allowed only while nothing was cut: else 409 `ALREADY_CUT` (use the rest).
- Bulk: minimum and maximum follow `points.use_minimum` / `points.use_maximum`, always with two decimals:
  `points.precision` is not asked. `max_points × most` (or units) over 1,000,000: 422 `POINTS_TOO_LARGE`. The form is
  filled from `bulk.unit_name`, `bulk.min_quantity`, `bulk.max_quantity`; what the manager sends is what counts.
- Split: the same two rules and `points.precision` for every part (`details.part` = its number from 1). A part's
  deadline before the task's start: 422 `DEADLINE_BEFORE_START`. `whole_bids` null follows `split.whole_bids`.
- `negotiable` holds when the task, or any part, has a deadline.
- `task_lots` is written or updated with the round. A task published with neither: the row is removed if it is not a piece,
  or `kind` becomes `single` if it is.
- One notice per person as before; it says how many units or parts.

## Bidding

- `SendBid`, one price only: 422 `BID_KIND` when it is not the kind this round takes, or `points` on a split round
  without `whole_bids`.
- Quantity: `units` within least and most (none: all): 422 `UNITS_TOO_FEW` / `UNITS_TOO_MANY`, `details.limit`.
  `unit_points` against the minimum and maximum: the present `BID_TOO_LOW` / `BID_TOO_HIGH`, field `unit_points`.
  `take_fewer` is required when `bulk.award_fewer` is `asked` (422 `FIELD_REQUIRED`), refused otherwise
  (422 `FIELD_HIDDEN`). `points` is stored as `worth(units, unit_points)`.
- Parts: each a part of this round (422 `UNKNOWN_PART`), each within its own range, field `parts`, `details.part_id`.
- Whole: within the sum of the minimums and the sum of the maximums; a sum is null when any part has none.
- A date: for a quantity or the whole task as before. For parts, each line has its own, compared with the part's
  deadline (its own or the task's); one `deadline_reason` for the bid, required when any line moves.
- One bid per person per round; withdrawing withdraws all of it. A relisted lot or part is another task and another
  auction: whoever bid, lost, won or withdrew before may bid. The audience check is the ordinary one, so M6 bans need
  one place only (`invited` and `audience` in `auction_round_common.py`).
- Whoever read the bids of a task is copied to `task_bid_readers` of every task cut from it, and
  `managers_may_bid` is false for it when the round before had bids its managers were free to read.
- An employee's answers never say how many units are left, who won, at what price, or that a part got no bid.
  `AuctionLot.units` is what the round offers, fixed at publishing.
- `OwnBid.won_units`, `won_points`, `parts[].won` only for the reader's own bid.

## Awarding

`POST /auction-houses/tasks/{id}/award-units` (`AwardUnits`) and `/award-parts` (`AwardParts`), both answer `Comparison`.
The whole of a split task goes through the present `/award` with that bid. Any other mix: 409 `BID_KIND`.

- One award ends the round: bids not chosen are `lost`; a bid that won something is `won`. The same guards as `award`:
  bidder, unfinished, sealed, closed, house active, bid still `sent`, bidder still a member.
- Units: `measure(...)` in the order sent must give exactly the units sent, none 0: else 409 `AWARD_CHANGED`.
  Won units go to `house_bids.won_units`.
- Parts: the bid must price the part. Sets `house_bid_parts.won`.
- `award.reason_for_non_lowest` on: `choice_reason` is required by `passed_over` (bidders no longer in the house, or
  blocked by the limit, do not count), `parts_need_reason`, or `whole_needs_reason`. 409 `CHOICE_REASON_REQUIRED`.
- Open-task limit: every piece is one more task. A person is over when open tasks + the pieces before this one in the
  same award reach the limit. `block`: 409 `OPEN_TASK_LIMIT`. `warn`: 409 `LIMIT_REASON_REQUIRED` with
  `details.people`, one reason for the award, kept on the pieces that are over. `ManagedBid.room` says how many
  still fit, so the screen and the server agree.
- Each piece: `cut_piece`, then the present `auction_task_awards.award` with its `bid_id`, stage `held`. Deadline: the
  bidder's date for it, else the part's, else the task's.
- Winner's notice: one per person, opening their first piece, saying what they won and for how many points in all.
  Losers' and managers' notices as in M2.

`cut_piece` copies, once: description (the part's if it has one), priority, labels, start date, metrics, managers'
checklist items not ticked, dependencies, task-level settings (except the `bulk.*` and `split.*` ones), managers' files
(new row, same stored file: house files are never deleted from disk) and bid readers. Not comments, estimate, or history. Title: the
part's, else the task's. Activity on the piece: `created`.

## What nobody took

Open from the moment no round is live and something is left: also after a cancelled round. `can.rest`.
`POST /auction-houses/tasks/{id}/rest/{relist|assign|drop}` with `RelistRest`, `AssignRest`, `DropRest`; all answer
`Comparison`. `left` must be what is left now, and a part undecided: else 409 `REST_CHANGED`. Same guards as publishing:
bidder (`OWN_BID`), house active, no live round.

- Relist: each lot from `cut(left, lot_size)`, at most 50 (422 `TOO_MANY_LOTS`), is a new `bulk` task with its own
  round; its least and most are the round's before, never more than the lot. A part is a new `single` task. Audience,
  invites and negotiable follow the round before; length is `length_hours` or the rule. One notice for all lots.
- Assign: `assignment.direct` as for `assign` (409 `DIRECT_ASSIGNMENT_OFF`), membership, limit, precision for a part's
  points. The bounds and the least and most of the auction do not bind a manager. Total over 1,000,000: 422.
- Drop: adds `dropped_units`, or sets `dropped_at`. If nothing was ever cut and all is dropped, the task is archived.
- Whatever leaves nothing undecided sets `settled_at`.

## Locks

Ancestors first (top down), then the task, then the house. `auction_lots.lock_family(db, task_id)` locks the ancestors and
runs before `lock_task` in: the last acceptance, archiving, both awards and the three rest writes. After posting or archiving a piece:
`auction_lots.finish_ancestors(db, task)`.

## The owner's answers after M3

- `assign` on work the manager holds or has a share in: 403 `OWN_WORK`, to the same or another person; `can.assign`
  false. An admin account counts through its person like any other. Changing the agreed points of the present holder needs `Assignment.reason`:
  422 `FIELD_REQUIRED`, field `reason`; kept in the activity as `points_changed`, shown to managers only.
- Work the manager holds or has a share in: they do not change its deadline, its metrics or its own rules (`PUT /settings` with
  `level: task`, the acceptance steps among them): 403 `OWN_WORK`; `can.edit_terms` false. Sending the present value is no change. Title,
  description, labels, dates of starting and the rest stay open to them. Anyone else changing the deadline, metrics or rules of held work
  sends `reason` (`HouseTaskUpdate`, `SettingsUpdate`): 422 `FIELD_REQUIRED`, field `reason`; kept in the activity as `updated`. Publishing and the next version of a routine are as before.
- `assign` and `publish` as a single step are refused on an unheld bulk or split task that is or can be cut: 409 `USE_REST`.
- Screenshots: an employee acceptor follows `acceptance.employee_screenshots` (off), a dashboard account follows
  `acceptance.show_screenshots` (on). Count, list and each picture ask the same function.

## Other answers

- `Card.lot`, `TaskDetail.parts` (for everyone on the task), `AuctionLot`, `AuctionDetail`, `Comparison.lot`: see the types.
  `Comparison.lot` for a `bidder` or `may_bid` reader: `pieces` with people but without points (`null`).
- `EMPLOYEE_ACTIVITY` gains nothing. Managers' new actions: `units_awarded` (units, people), `parts_awarded` (parts,
  people), `rest_relisted` (units or part, lots), `rest_assigned` (units or part), `rest_dropped` (units or part).
  The bids' prices are in none of them.
- The dashboard opens `/auction-houses/{house}/tasks/{task}/bids` (the present compare route) for every kind: compare, award a
  quantity, award parts, and the rest are one page that picks its body from `lot`, `auction.state` and `can.rest`.
- A new `house_auction_closed` notice and the "waiting for a decision" count stay about rounds. A task with something left and no live round
  shows on the board in the auction column with `lot.left`.

## Who writes what

| Agent | Files |
|---|---|
| A1 | `services/auction_rounds.py`, `auction_round_common.py`, `auction_bids.py`; new `auction_round_clock.py` (the minute job, moved out for size), `auction_lot_terms.py` (publishing), `auction_lot_bids.py` (checks and answers for bidders); `create` in `auction_tasks.py` |
| A2 | New `auction_lots.py`, `auction_lot_awards.py`, `auction_rest.py`, `auction_lot_views.py`; `auction_viewers.py`, `auction_task_views.py`, `auction_task_common.py`, `auction_tasks.py` (all but `create`), `auction_houses.py` counts, `auction_reviews.py`, `auction_review_views.py`; new route file `api/v1/auction_lots.py` |
| B | Dashboard: `components/**`, `queries/**`, `api/tasks.ts`, `model/{auction-terms,task-form,compare}.ts`, routes |
| C | `employee/**`, `model/{auctions,bid-drafts,work}.ts`, `api/portalClient.ts`, desktop `src/ui/auctions/**` and its bridge |
| E | Backend tests, `tests/data/auction_lots.json`, `lots.test.ts` |

`kit/lots.tsx`, `kit/lots.css`, `kit/icons.tsx`, `model/lots.ts`, `model/types.ts`, the schemas, models, settings and the migration are the
lead's. A small, needed change there is allowed; say so in the report.

Signatures both sides rely on:

- A2, in `auction_lots.py`: `lot_of(db, task_id) -> TaskLot | None`; `units_left(db, lot) -> int`;
  `was_cut(db, task_id) -> bool`; `ancestors(db, task_id) -> list[UUID]` (top down);
  `lock_family(db, task_id) -> None`; `undecided_parts(db, round_) -> list[AuctionPart]`;
  `cut_piece(db, admin, task, house, *, kind, units=None, part=None, deadline=None) -> Task`;
  `settle(db, task) -> None`; `finish_ancestors(db, task) -> None`; `not_settled() -> ColumnElement[bool]` on `Task`.
- A1, in `auction_lot_terms.py`: `write_terms(db, task, round_, terms, values) -> None` (lot row, units, parts), used by
  `open_round`; and in `auction_rounds.py`: `open_round(db, admin, task, house, terms, values, *, bulk=None, after=None, lots=1, tell=True) -> TaskAuction`.
  `after` is the round whose audience, invites and negotiable are copied; `bulk` is a `(units, least, most)` for a relisted lot, whose unit is
  already on its `task_lots` row; `lots` only changes the notice.
  `end_round(db, admin, round_, now) -> None` marks it awarded; `standing_bids(db, round_) -> list[HouseBid]`.
- Error answers use `ApiError` with plain English messages; the screens translate by code in `model/errors.ts` (B adds the codes; C uses them).
