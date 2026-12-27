# Contract M6: work that comes back, strikes and bans

Adds to contract-m1.md to contract-m5.md; where they differ, this one wins. Shapes: `model/types.ts` (section "failure, strikes and bans",
`Card.came_back`, `Can.take_back`, `Can.strike`, `ManagedBid.banned`, `Member.banned`, `EmployeeStatus.standing`, `AdminStatus.strikes`)
and `schemas/auction_houses.py` (`FailTask`, `GiveStrike`, `CancelStrike`, `LiftBan`). Look: `design/prototype/src/strikes.tsx`,
`strikes.css` and `design/DESIGN.md`. The choices behind it: `decisions-while-away.md`.

## Work taken back: `POST /auction-houses/tasks/{task_id}/fail` → `TaskDetail`

- For managers of the house and admins, when someone holds the task and it is not finished (409 `TASK_FINISHED` as elsewhere). Not on one's own work or
  shares (403 `OWN_WORK`), not by someone who bid on it (as `assign`), not by a veiled manager (409 `POINTS_SEALED`).
- `failure.reason_required` (company, house, task): 422 `FIELD_REQUIRED`, `field: reason`.
- The active award ends with `failed_at` and `fail_reason`. Live deliveries, steps, open tickets and shares end as when work is given to someone else.
  No points are posted for anyone. The task goes to the auction column with nobody on it and nothing live: `can.publish`, `can.assign` and `can.edit` are true.
- Files, comments, checklist and activity stay. **Tracked time, sessions and screenshots are not touched**; a tracker still on the task falls to "No task" by the rule
  that already covers work given to someone else.
- A piece stays its own card: it does not go back into the lot it came from. A version of a routine stays that version.
- Failing never gives a strike, and nothing else does either.
- `returned`: from the last award, when it failed and nobody holds the task. `earlier`: every bid that stood in earlier rounds, for a reader of the bids only;
  otherwise empty. For a piece, the bids on what it was cut from, that part or a unit price. Assigning and publishing are the existing routes.
- Activity: `work_failed` with `employee_id` and `reason`. Employees never see another person's failure: not in activity, not in a later holder's task.
- Notices by `notifications.returned`: `house_work_returned`. The person's notice carries the reason.

## Strikes (`api/v1/auction_strikes.py`, `services/auction_strikes.py`, `auction_strike_views.py`)

| | |
|---|---|
| `GET /auction-houses/strikes` | `StrikeBoard`: people of the houses the reader manages (admins: everyone) with an active strike or a ban |
| `GET /auction-houses/{house_id}/strikes/people` | `StrikePeople`: members who can be given one, without the reader |
| `POST /auction-houses/strikes` | `GiveStrike` → `StrikeBoard` |
| `POST /auction-houses/strikes/{id}/cancel` | admins, `CancelStrike` → `StrikeBoard`; 409 `BANNED` while a ban stands on it (lift that instead) |
| `POST /auction-houses/bans/{employee_id}/lift` | admins, `LiftBan` → `StrikeBoard` |

- `strikes.enabled` off: every route answers 409 `STRIKES_OFF`, `AdminStatus.strikes` is false, a standing ban does not apply and no one sees a standing. Turning it on again brings it all back.
- Who gives: `strikes.who_gives`. A manager gives it in a house they manage, to a member of that house or to someone who had the named task. `task_id` must be in that house. Never to
  oneself (403 `OWN_STRIKE`); nobody cancels their own strike or lifts their own ban.
- `strikes.reason_required`: 422 `FIELD_REQUIRED`. `seen` differs from the active count: 409 `STRIKES_CHANGED`. Already banned: 409 `ALREADY_BANNED`.
- The employee row is locked, then active strikes are counted over all houses. Reaching `strikes.ban_at` writes the ban in the same
  transaction. Changing the number later bans and frees nobody by itself.
- Lifting: ends the ban, sets every active strike to `reset`.
- Reasons: `strikes.reasons_visible_to`. Hidden ones are null with `reason_hidden` true, and their `task` and `by` are null. Admins and the person read all.
- Notices by `notifications.strike` of the house (company's for a lifted ban): `house_strike`, `house_ban`, `house_ban_lifted`. The person's own carries the reason. Another person's reason is never in a
  notice to managers who may not read it. A ban gives one notice, not two.
- A strike never changes attendance, hours, pay, or any task held.

## The ban

One function, `auction_strikes.banned(db, employee_ids) -> set[UUID]`, asked by:

- Sending or changing a bid: 403 `BANNED`. Withdrawing stays possible. `can_bid` is false. Open auctions stay readable.
- "New auction" and "closing soon" notices leave out the banned; `auction_count` is 0 for them.
- `comparison`, `award`, `award-units`, `award-parts`: with `strikes.open_bids` = `set_aside` the bid stays in the list with `set_aside`, is never `lowest`, does not count for "lower bid exists"
  or cheapest parts, and choosing it gives 409 `BIDDER_BANNED`. It counts again when the ban is lifted before the award. With `count` nothing changes for bids already sent.
- A manager with a ban as employee is an employee here: the same.
- Direct work and helping stay possible; `Member.banned` lets the form say so.

## Screens

- Dashboard: "Strikes" in the menu (when `AdminStatus.strikes`), `/auction-houses/strikes`; the give, cancel and lift pop-ups; "Take the work back" and the returned state in the task
  pop-up; the "Came back to you" card; the set-aside state in the three award screens; the banned mark in person pickers.
- Employee: `Standing` on "My points" (count) and, when banned, on open auctions and in place of the bid form for all three kinds. A half-written draft is kept, not deleted, while banned.
- Notices of these types open "My points" for the person (`Place.view` `points`) and the strikes page for managers; `house_work_returned` opens the task for managers and "My points" for the person.

## Who writes what: as in contract-m5.md (A backend, B dashboard, C employee and tracker, E tests).
