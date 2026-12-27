# Contract M5: routine tasks, and the owner's answers after M4

Adds to contract-m1.md to contract-m4.md; where they differ, this one wins. Response shapes: `model/types.ts`
(`Routine*`, `VersionChange`, `OwnVersion`). Request shapes: `backend/app/schemas/auction_houses.py`
(`NextVersion`, `MakeRoutine`, `RoutineUpdate`, `ArchiveTask.confirm_closes`). Look: `design/prototype/src/routines.tsx` and
`design/DESIGN.md`.

## The model

- `routine_tasks` is the umbrella: house, name, `stopped_at`. `routine_versions` links one task to it with a number and
  `terms`, a snapshot of what was published. `tasks` has no new column. A version is an ordinary task of any kind.
- A piece (a task with `task_lots.from_task_id`) has no version row. Its version is the one of its topmost ancestor, and all
  pieces count together as that one version. A piece cannot be made a routine of its own (409 `PIECE_OF_TASK`).
- Numbers are 1, 2, 3 and never reused. Writers lock the task, then the house, then the routine row.
- `terms` holds the fields of `VersionChange`: title, description, kind, units, unit, parts (their number), min and max points,
  days (publishing day to deadline), length_hours, negotiable, audience, priority, metrics (id to score). A version made from an existing
  task takes them from the task and its first round. `changes` compares two snapshots, in the order of the type.
  `metrics` shows `null` to `null`: the screen says "metrics changed".
- Everything needs `routine.allowed` for making and publishing: 409 `KIND_OFF`. Reading what exists always works.

## Routes (dashboard, `api/v1/auction_routines.py`, service `auction_routines.py`; views in `auction_routine_views.py`)

| | |
|---|---|
| `GET /auction-houses/{house_id}/routines?cursor=` | `RoutineList`, active first, newest version first, 20 at a time |
| `GET /auction-houses/routines/{id}` | `RoutineDetail` |
| `GET /auction-houses/routines/{id}/next` | `RoutineNext`; 409 `ROUTINE_STOPPED` |
| `PATCH /auction-houses/routines/{id}` | `RoutineUpdate` → `RoutineDetail` |
| `POST /auction-houses/tasks/{task_id}/routine` | `MakeRoutine` → `RoutineDetail`; 409 `ALREADY_ROUTINE` |

- Creating: `HouseTaskCreate.new_routine` makes this task version 1. `next_version` makes it the next one: the routine must be in this
  house (404 `ROUTINE_NOT_FOUND`), active (409 `ROUTINE_STOPPED`), `number` must be the next free one (409 `VERSION_EXISTS`),
  and with `routine.overlap` = `block` the newest version must be finished (409 `VERSION_UNFINISHED`). With `warn` the server allows it; the
  form shows the warning.
- `next_version.file_ids`: managers' files of the last version (else 422 `UNKNOWN_FILE`). New rows, same stored file, as `cut_piece` does.
  They count for "attachments required" and for the file limit.
- `next`: values of the last version as it is now (its text, labels, metrics, managers' checklist items unticked, managers' files,
  task-level settings), and the terms of its first round. A version given directly has no round: kind single, minimum and
  maximum empty. `days`: publishing day to deadline, at least 0. People and teams that no longer take part are left out. Dependencies are not copied.
- Making a routine from a held or finished task is allowed. From an archived one it is not (404).

## Statistics of a version

One function per rule, in `domain/auction_houses/performance.py`, used again by M7: pure, no SQL.

- Finished: the task's stage is `done` and points were posted for it or for a piece. `closed`: archived or settled without any posted
  points and nothing running. A finished version with some pieces dropped is still finished.
- Points: the sum of `task_point_entries` of the version and its pieces. `unit_points`: that sum over the accepted units.
- Days: first award to last posting, in days with one decimal at most. `late_days`: the first hand-in against that task's deadline, by the
  company's day (the time zone already used in `auction_points.py`), the worst piece; 0 when none was late. A return does not make work late; it is counted in `returns`.
- Bids: not withdrawn, over all rounds of the version and its lots. While a round is live it follows
  `auction_viewers` for this reader (null where the count is not theirs to see).
- Time: `work_sessions` through the function that already counts a task's time. Several tasks in one query.
- Totals use finished versions only. On time: versions with `late_days` 0 of those with a deadline.
- The list and the detail make a fixed number of queries, whatever the number of versions.

## Employees

- `Card.routine` and `AuctionLot.routine` name the version. `AuctionDetail.my_versions`: versions of the same routine whose work this person
  held or helped with and was paid for: their own points, their units, days, date. Nothing about anyone else, no totals, no other numbers.
- Employees have no routine route.

## Earlier winners' points (owner's answers of 28 Dec 2026)

In a house that lets managers bid, a manager who may still bid must not see what earlier winners got. One function answers for every
screen: `auction_viewers.veiled(db, admin, task_ids) -> set[UUID]`, the tasks whose price is hidden from this account.

- A task is veiled when its family has something this person may still bid on. The family of a task is every task cut from the same
  topmost ancestor and every version of the same routine with its pieces.
- "May still bid on": the role on that task is `may_bid`, and either its round is live (`open` or `closed`), or it was cut and
  something of it is still undecided. An account of nobody, or a house where managers may not bid, is never veiled and costs no extra query.
- It ends when they bid on it, or read its bids (`read_bids`), or when nothing in the family is open any more.
- Hidden: `points`, `mine`, `points_hidden: true` on the card and the task; every amount in `shares`, `delivery.posted` and
  `delivery` points; activity details `points`; the bids of the veiled task's own rounds (`comparison` answers as for `may_bid`: no bids,
  `viewer: "may_bid"`, and `read` opens the bids and lifts the veil only for that task's own round, not for the family); the points of pieces in
  `ManagedLot`; the review queue's points and `points_pending`; every points figure of the routine pages, with `points_hidden: true`,
  `last_points` empty; `MyPoints` is their own and stays.
- Reading the bids of an earlier version does not lift the veil: refuse it with 409 `BIDS_SEALED` while the family is open and they may still bid.
- Notices to managers that name the points of a person's work leave the points out for a manager who would be veiled.
- A veiled manager cannot accept work, change its points or shares, or assign it: 409 `POINTS_SEALED`. Another manager or an admin does.

## Nobody gives work to themselves

- `assign`, `create` with `assignment`, and `rest/assign`: `employee_id` equal to the account's own person: 403 `OWN_ASSIGNMENT`, for managers
  and admins alike. `Member.is_you` lets the form say so before.
- In a house with one manager an admin does it. An admin asks another admin.

## Archiving a partly given-out task

- `TaskDetail.archive_closes`: units or parts nobody took, and active, unfinished tasks waiting on this one. Null when nothing was cut or nothing is
  left, and for employees. With something left, `ArchiveTask.confirm_closes` must be true: else 409 `CONFIRM_CLOSES`, `details` as `archive_closes`.

## Who writes what

| Agent | Files |
|---|---|
| A | Everything in `backend/app`. New: `auction_routines.py`, `auction_routine_views.py`, `api/v1/auction_routines.py`, `domain/auction_houses/performance.py`. Split a file that would pass 700 lines |
| B | Dashboard: `components/**`, `queries/**`, `api/tasks.ts`, `api/houses.ts`, new `api/routines.ts`, `model/{task-form,auction-terms,requests,errors,messages,activity}.ts`, routes; their `.test.ts` |
| C | `employee/**`, `model/{auctions,work}.ts`, `api/portalClient.ts`, desktop `src/ui/auctions/**`; their `.test.ts` |
| E | `backend/tests/**` |

`kit/**`, `model/types.ts`, schemas, models, settings and the migration are the lead's. A small, needed change there is allowed; say so in the
report. Error codes added here: B adds their words to `model/errors.ts` or `messages.ts`, where the others are.
