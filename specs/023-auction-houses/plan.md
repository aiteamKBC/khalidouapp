# Spec 023 — Plan

Read `spec.md` first. Findings below come from the code at commit `b4dfaad`.

## 1. What exists

| Area | Today | Consequence |
|---|---|---|
| Task ownership | `tasks.project_id` required; `projects.team_id` required; every scope check goes task → project → team (`services/projects.py`, `services/team_scope.py`) | A house spanning teams needs the task's parent changed from project to house. |
| Task extras | Checklist, comments, attachments, dependencies, activity, labels, priority, estimate, blocked, recurrence hang off `tasks.id` | Keep the `tasks` table and all of these survive. |
| Time tracking | `work_sessions`, `screenshots`, `meeting_records` carry nullable `task_id` and `project_id`; `list_employee_tasks` and `get_employee_task_context` feed the tracker's picker; `ensure_general_work_project` creates a fallback | Per-task time and screenshots already exist. The fallback is removed and tracking must run with no task. |
| Points rules | `services/task_delivery.py` (1,346 lines), rules as code | Replaced. |
| Agreement | `task_deliveries`: one row per task, one auction, one tester slot; `task_bids` | Replaced. Cannot hold quantities, parts, a chain or tickets. |
| Ledger | `task_point_entries` and `domain/task_points.py` | Kept; add `house_id`. |
| Reviewers | Admin accounts with `tasks.quality.review` / `tasks.rewards.approve` | Named employee acceptors need an employee-side review path. |
| Notifications | `task_notifications`; tracker polls every 30 s, one toast per poll (`electron/services/taskNotifications.ts`); toast click unverified | Kept and extended; show every fresh notice; verify the click. |
| Desktop Tasks page | `src/ui/pages/TaskInbox.tsx`; every action opens the browser portal by signed handoff | Employee screens must render inside the tracker window. |
| Dashboard Kanban | `routes/_app.projects.tsx` (3,033 lines) | Rebuilt for houses as feature modules, not one route file. |

## 2. Keep, replace, re-parent

- **Keep:** `tasks` and its extras, the ledger and share arithmetic,
  notifications, activity log, per-task time, capability and scope machinery.
- **Replace:** `task_deliveries`, `task_bids`, `task_delivery.py`, the
  `features/task-delivery` components.
- **Re-parent:** tasks move from project/team to house; scope moves from team
  ownership to house membership and house management.

While `AUCTION_HOUSES_ENABLED` is off, the old system, including
`TASK_POINTS_ENABLED`, must behave exactly as today. Build the new modules
beside the old ones; remove the old ones only in M8.

## 3. Guardrails

- Never touch attendance, payroll, accrual, idle, clock or screenshot capture
  logic. Removing the tracking fallback changes which task a session is linked
  to, never how time is counted. State this in the R08 consequence note.
- Additive migrations only until M8. M8's deletions are a separate, reviewed
  migration that nulls `task_id`/`project_id` on `work_sessions`, `screenshots`
  and `meeting_records` before deleting tasks and projects.
- Company scoping on every table and query. House scope on every read and
  write. Sealed-bid privacy enforced on the server, never only in the UI:
  employee responses use an allow-list projection.
- Writers lock the task row first, then the house, in that order.
- Points post exactly once; ledger stays append-only and idempotent.
- No business logic in routers or route files; follow `AGENTS.md` and the
  architecture checks.
- English and Arabic with right-to-left for every new screen.

## 4. Settings engine

One resolver: `effective_setting(company, house, task, key)` returning the task
value, else the house value, else the company default. Typed keys with
validation, stored as rows or a validated JSON document per level, audited on
change. Settings screens are generated from the key catalogue so a new key
appears without new screen code.

Catalogue (minimum):

- Task form: per field, shown / required (title always required).
- Metrics: list per house (name, order, active); scale fixed 0–10.
- Points: use minimum, use maximum, whole or decimal.
- Auction: default length, default audience, show bidder count, allow
  withdrawal, notify losers, close reminder.
- Deadline: negotiable by default.
- Bid form: per element (points, deadline proposal, text, link, attachment),
  shown / required.
- Award: reason required for a non-lowest bid.
- Helpers: allowed, helper must accept, manager must approve.
- Acceptance: chain steps and people, documentation required, tickets on/off.
- Bonus: on/off, maximum percent, reason required; creativity options on/off.
- Bulk and split tasks: allowed, unit name, quantity limits.
- Routine tasks: allowed.
- Strikes: on/off, number before a ban, who may give, who may lift.
- Notifications: event → audience.
- Kanban: column names and order.
- Leaderboard and statistics: visible to employees or managers only.

## 5. Data model (direction, not final)

`auction_houses`, `auction_house_teams`, `auction_house_managers`,
`setting_values` (level, owner id, key, value), `house_metrics`,
`task_metric_scores`; `tasks.house_id`, `tasks.parent_task_id` (parts),
`tasks.routine_id` + `routine_tasks` (umbrella); `task_offers` (the auction on a
task or part: min, max, unit, quantity, closes_at, negotiable, audience),
`task_offer_bids` (points, quantity, proposed deadline, proposal, state),
`task_awards` (bid → assignee, quantity, agreed points),
`task_award_shares` (helper, percent, accepted_at),
`task_acceptance_steps` (order, person, state), `task_submissions`
(documentation, revision), `task_tickets` + `task_ticket_messages`,
`employee_strikes`, `employee_bans`; `task_point_entries.house_id`.

## 6. Milestones

Each milestone ships dashboard, portal and desktop together, is usable on its
own, and ends with a design review against M0.

All milestones are built on one branch, `feat/023-auction-houses`, and pushed
when each is done. No pull request is opened for a milestone; the owner opens
one when ready to merge.

Tests are written in every milestone and not run until the end. After the last
milestone the owner asks for one full run of every suite, and what fails is
fixed then. `final-test-run.md` is the running list of test files, commands and
hand checks; it is updated in the same commit as the tests.

**M0 — Design.** Use the frontend-design skill and every other design or UI/UX
skill available. Produce: one visual direction for dashboard, portal and
desktop; a shared component set (cards, board columns, bid form, countdowns,
badges, podium, charts, empty and loading states, notifications); clickable
versions of the key screens (house list, house Kanban, publish task, auction
card and bid form, manager bid comparison, review queue, ticket thread,
balances, leaderboard, statistics) in light and dark, English and Arabic.
**Stop for the owner's approval before M1.**

**M1 — Houses and boards.** Houses, teams, managers, admin view. Settings
engine and settings screens. `tasks.house_id` with every existing task setting
and dependencies. House Kanban. Direct assignment with points. Tracking without
a task; optional "working on this now". Desktop shell rendering the employee
screens inside the tracker window (same screens as the portal, authenticated
without leaving the app).

**M2 — Auctions.** Publish with configurable fields and metrics, min/max,
deadline and negotiable flag, audience. Sealed single bid with proposal. Close
and reminder. Award with reason. Results to winners and losers. Desktop
notifications with verified click-through.

**M3 — Delivery and acceptance.** Submission with documentation, time and
screenshots. Acceptance chain with named acceptors and their review queue.
Tickets. Pending points, bonus, posting with house breakdown. Helpers and share
acceptance.

**M4 — Bulk and split tasks.** Per-unit pricing, quantity bids, several
winners, re-auction of the remainder. Parts, bids on parts or the whole, mixed
awards.

**M5 — Routine tasks.** Umbrella and versions, manual republish with edits,
statistics per version and combined.

**M6 — Failure, strikes and bans.** Failure flow; manual strikes; company-wide
ban at the configured number; admin lift and reset.

**M7 — Balances, leaderboard and statistics.** As spec section 12.

**M8 — Removal of the old system.** Delete old projects and tasks; unlink, do
not delete, sessions and screenshots; remove the project screens, the old
task-delivery code and `TASK_POINTS_ENABLED`.

**M9 — Design polish.** Final pass over every screen with real data: motion,
spacing, empty states, right-to-left, small-window desktop layout,
accessibility.

Order: M0 → M1 → M2 → M3 are sequential; a pilot house can run after M3. M4 to
M7 are independent and may run in parallel or be reordered. M8 only after the
owner says the new system is in use. M9 last.

## 7. Parallel agents

The lead session writes all migrations and the shared contract for a milestone
alone, then runs agents in separate worktrees:

| Agent | Scope |
|---|---|
| A | Backend services and API for the milestone |
| B | Dashboard screens (managers, admins) |
| C | Employee screens shared by portal and desktop, and the desktop shell |
| D | Notifications, tracker integration, time and screenshots on tasks |
| E | Tests and end-to-end contracts |

## 8. Owner's decisions and open points

Decided on 27 Dec 2026, after M0. Every rule below is a setting.

- The M0 visual direction is approved.
- The leaderboard is visible to everyone. Statistics are for managers and
  admins; each employee also sees his own.
- Teams are the ones already in Khaliduo. An admin chooses each team's colour
  and shape in settings; every existing and new team gets a default.
- Statistics bands start at 150% (far above), 115% (above) and 85% (below). The
  average is per house by default.
- A bid may carry several files, at the size limit task attachments use today
  (20 MB). The number of files and the size are settings.
- No limit on open tasks by default; a house may set one. The bid comparison
  shows how many open tasks each bidder holds. At the limit it warns, and the
  manager can still award with a written reason. A house can choose "block"
  instead (`work.limit_action`).
- Column names, metric names and any other name a house or admin types have an
  English and an Arabic version. The second is optional; if only one is typed it
  shows in both languages.
- Strikes are company-wide only. Admins set the limit and who may give strikes.
  By default any house manager can, with a reason. Only admins lift a ban.
- The settings screens and design round 2 are approved, with four rules for the
  build: compact one-line headers on working screens, wide board columns that
  scroll sideways, no repeated crest on one house's board, and confetti that
  plays once. `design/DESIGN.md` holds them.
- The employee moves his own card to In progress, or it moves when he picks
  "working on this now". Award and accept stay buttons. Columns are configurable
  per house, so drag rules follow what a column means, not a fixed list.
- Settings, bulk, split, routine, helper and strike screens are designed at the
  start of their milestones and shown before they are built.

Original questions:

- Who may see the leaderboard and statistics: everyone, or managers and admins.
- Whether an employee may hold a maximum number of open tasks at once.
- Whether proposals may include file uploads, and the size limit.
- Anything in the spec that the code makes impossible or risky.

### M1 as built

- 74 settings exist. Five were added after the approved prototype:
  `work.holder_edits_checklist`, `work.holder_can_block`,
  `work.dependencies_block_start` (off by default), `notifications.comment`
  and `notifications.blocked`.
- In M1 a manager creates a task and assigns it directly. Auctions arrive in
  M2, handing in and accepting in M3; their settings can be edited already.
- The kit keeps the approved bid, leaderboard and statistics styles for the
  milestones that build those screens.
- `task_form.attachments = required` is checked by the form only, because files
  are sent after the task exists.
- Notification text is English only, like the rest of the notification system.

### Owner's answers after M1 (27 Dec 2026)

- Sessions and screenshots with no task, or on a house task, are visible to every manager who has
  rights over the employee.
- The selected task is kept across a pause while the tracker stays open. After a restart or on a new day
  nothing is selected and "Continue on <last task>" is offered.
- The holder may tick and untick every checklist item and add his own; he may not delete or reword items a
  manager created. Checklist changes and blocks are in the task's activity log.
- With the flag off the four tracker task routes, the points history and the automatic restart answer
  as on main (`test_auction_flag_off.py`). No-task and house-task time stays in every total and is
  labelled. A house with "everyone" on includes people in no team.

### M2 as built

- 76 settings. Added: `auction.closing_soon_hours` (6) and `auction.managers_may_bid` (off).
- Migration `20261228_000095` adds the auction tables and nullable columns on shared tables. It must run
  before this code is deployed, also while the flag is off.
- "Attachments required" is enforced by the server when a task is published or assigned.
- Notices are stored in English and Arabic; the screen or tracker shows the language it is in.
- A bid's draft lives in memory: leaving Work in the tracker loses it. The tracker has no list of
  house notices; a click there opens the task but does not mark the notice read.

### Owner's answers after M2 (27 Dec 2026)

- Managers and admins cannot bid by default. Where a house allows it, a manager or admin who bids on a
  task cannot see the other bids on that task and cannot award it; another manager of the house or an
  admin does. The server enforces this. Built in M3.
- 6 hours for "closing soon" stays, as a setting.
- A half-written bid survives leaving the screen. The draft stays on that device until the bid is sent
  or withdrawn, or the auction closes. Built in M3.
- M3 adds a list of past house notices to the tracker, with unread marks. A notice is read when it is
  clicked or when its task is opened.
- Managers seeing house tasks on the employee page is accepted as built.
- The owner does not run the tests. See section 6 and `final-test-run.md`.

### Owner's answers to the M3 design (27 Dec 2026)

- The helper and share-acceptance screens are approved, with two fixes: every figure is the exact number of
  points that will be posted (30% of 55 is 16.5), and at the tracker's smallest size every row of
  the share list can be seen above the bottom bar.
- An unanswered or declined share blocks handing in until it is accepted, taken back or kept by the winner.
- The winner can change an accepted share. The old one stays in force until the helper accepts the new one.
  Shares lock when the work is handed in; after that only a manager or admin changes them, with a reason.
- A helper sees everyone's shares by default. A per-house setting shows a helper only their own.
- Accepted as designed: helpers on one task (no limit), least the winner keeps (10%), who is told when a
  helper answers (the winner and the managers).

### M3 as built

- 86 settings. Added: `helpers.max_people`, `helpers.keep_percent`, `helpers.see_all_shares`,
  `acceptance.max_files`, `acceptance.max_file_mb`, `acceptance.show_time`,
  `acceptance.show_screenshots`, `acceptance.after_ticket`, `board.done_days`,
  `notifications.share_answered`.
- Migration `20261229_000096` adds the share, delivery, acceptance and ticket tables. It must run before
  this code is deployed, also while the flag is off. It cannot be undone once such data exists.
- Everything hangs on the award. Points are posted once, by the last acceptor, always a house manager
  or company admin, to the cent. A leftover cent stays with the winner.
- Nobody accepts work they hold or help with, under any account. A manager can pass over a named acceptor
  with a reason.
- Where managers may bid, the bids stay sealed for a manager who could still bid. Reading them ends that
  person's right to bid on the task. A manager who bid sees only their own bid and does not award,
  close, extend, cancel, assign, publish or archive while the auction is live.
- An acceptor sees time and screenshots of the people on that task only, and only during their turn.
- A manager who bid still sees, after the award, who has the work and for how many points.
- An unsent bid's draft is dropped when it is sent or withdrawn, or when the screen learns that the
  auction is over. One that is never opened again is removed 14 days after closing.

### Owner's answers after M3 (27 Dec 2026)

1. A manager who bid and lost still sees on the board who won and for how many points.
2. A manager who holds or helps on a task cannot change that task's agreed points or shares. Another manager of
   the house or an admin does it, with a written reason. The server enforces it. (Built in M4.)
3. Time stays visible to every acceptor. Screenshots are on by default for managers and admins and off by default
   for an employee acceptor, with a per-house setting to turn them on: `acceptance.employee_screenshots`. (Built in M4.)
4. Accepted: nobody accepts work they hold or help with; an absent acceptor can be skipped with a reason; review
   continues with the person who opened the tickets; accepted work leaves the board after 30 days; unused bid
   drafts go 14 days after the auction closes; reading the bids ends a manager's right to bid on that task.

### M4 design (approved 27 Dec 2026)

- Screens: publish (three kinds), bid on a quantity, bid on parts or the whole, award a quantity, award parts,
  and what nobody took. Rules are in `design/DESIGN.md`.
- New settings: `bulk.award_fewer` (give the rest only if the bidder agreed; or always; or never),
  `bulk.relist_lot` (lot size when the rest goes back in auction; default all as one lot),
  `split.whole_bids` (on). `bulk.unit_name` becomes the form that follows a number ("photos").
- Assumptions: every awarded quantity and every awarded part becomes a card of its own, with its own delivery,
  acceptance, helpers and points. A bidder on several parts may win only some. A bid is for parts or for the
  whole, never both. The bidder rules of M2 and M3 (sealed, one bid, no return after withdrawal) apply to the
  whole task, not to each part. Lots put back in auction are new auctions, so earlier bidders may bid again.

### Owner's answers to the M4 design (27 Dec 2026)

1. Approved with two additions, now in the prototype: the award-parts screen shows the cheapest part-by-part total
   beside the bids on the whole task and says which parts have no bid; where the deadline is negotiable, both
   award screens show each bidder's proposed date (a bidder on parts proposes one date per part).
2. When fewer units are left than a bid asked for, the rest is given only if the bidder agreed. "Always" and
   "never" stay as settings.
3. A bidder on several parts can win only some of them. All or nothing means bidding on the whole task.
4. Leftover units or parts put back in auction are a new auction. Earlier bidders may bid again, also after
   withdrawing. A banned employee still cannot bid.
5. The three new settings are accepted.

### M4 as built

- `contract-m4.md` is the contract. Every won quantity, won part, assigned rest and relisted lot is an ordinary task,
  so delivery, acceptance, helpers, points and tracking did not change. A split task won whole stays one task.
- Migration `20261230_000097_lots` (not run): `auction_parts`, `task_lots`, `house_bid_parts`, and columns on
  `task_auctions` and `house_bids`. The shared `tasks` table is unchanged.
- Four settings, now 90: `bulk.award_fewer`, `bulk.relist_lot`, `split.whole_bids`, `acceptance.employee_screenshots`.
- Metrics and acceptance come from the task; the plan's "unless changed on the part" is done on the part's own card
  after the award, not while publishing.
- One request puts at most 50 lots back in auction. This is a safety limit, not a setting.
- A whole-task award also needs a reason when the cheapest parts together cost less.
- Archiving a partly given-out task closes what is left of it. Its pieces continue, but tasks that wait for it no longer do.

### Owner's answers after M4 (28 Dec 2026)

- In a house that lets managers bid, a manager who may still bid on leftover units or parts does not see what
  earlier winners got until they bid or give up bidding on it. Enforced on the server.
- A manager cannot assign work to themselves. Another manager of the house or an admin does it, with the points
  they choose; in a house with one manager, an admin does. Enforced on the server.
- Archiving a partly given-out task asks for confirmation and says that what is left will be closed and that
  tasks waiting on it will stop waiting.
- The other M4 decisions are accepted, including the fixed limit of 50 lots per request.
- These three changes are built with M5.

### M5 design (approved 28 Dec 2026)

- A routine is an umbrella with a name (English and Arabic) and numbered versions. Each version is an ordinary
  task, so bids, award, delivery, points and tracking do not change. A bulk or split task can be a routine too;
  its pieces count together as one version.
- Copied to a new version: title, description, files, labels, priority, checklist items (unticked), metrics, kind,
  points range, auction length, audience, acceptors, and the number of days to deliver. Not copied: bids, winner,
  helpers, tickets, comments, dates of the last version.
- A version counts in the combined statistics once it is accepted. Points are the posted ones, bonus included.
- Managers of the house and admins see every version. An employee sees only the versions they did.
- A routine can be stopped and started again. Nothing is deleted.
- New setting proposed: `routine.overlap`, when the last version is not finished: warn (default) or block.
- Open for the owner: whether the rule about earlier winners' points also covers earlier versions of a routine.

### Owner's answers to the M5 design, and working unattended (28 Dec 2026)

- The routine screens are approved. Publishing over an unfinished version warns; `routine.overlap` can block it.
- The rule that hides earlier winners' points covers earlier versions of a routine too, until that manager bids or gives up bidding on the new one.
- Employees see their own points from versions they did before.
- No side panels anywhere in the feature. Details open in a centred pop-up, large flows stay full pages (DESIGN.md).
- M6, M7 and M9 are designed, built and pushed without waiting. M8 is not done. Choices made meanwhile: `decisions-while-away.md`.
- After M9 every suite is run and fixed. This replaces "tests written and not run".

### M5 as built

- Two tables, `routine_tasks` and `routine_versions` (migration `20261231_000098`). `tasks` has no new column. A piece counts with the version at the top of its line.
- A manager who may still bid sees no price of related work on any screen, in notices or in the audit log (`auction_viewers.veiled`), and cannot decide about it.
- Nobody gives work to themselves: assigning, creating with a person, giving out what is left, and helpers' shares.
- Archiving a partly given-out task names what is closed and which tasks stop waiting, and the server asks for the confirmation.
- Contract: `contract-m5.md`.

### M6 as built

- Tables `house_strikes` and `bidding_bans`; `task_awards` has `failed_at` and `fail_reason` (migration `20270101_000099`).
- Taking work back, giving a strike and lifting a ban are three separate actions. No server job gives a strike.
- A ban counts in every house and is checked in every way of bidding, again after the lock. Open bids of a banned person are set aside, never deleted (`strikes.open_bids`).
- Only admins cancel a strike or lift a ban; lifting starts the count again. Work already held continues.
- Contract: `contract-m6.md`. Drawing: a wax seal that cracks with each strike and breaks with a ban.
- Added after the review: whoever holds or helps on a task cannot change its deadline, metrics or rules (`can.edit_terms`).

### M7 as built

- No migration: every figure is read from the points ledger, and only entries that belong to a house count.
- Leaderboard by month and all time, per house and for the company; podium for three, shared places, trend and movement, confetti once per opening.
- Statistics place each person against the average (`statistics.average_over` says who counts). Colleagues never see each other's strikes or time. An average that rests on fewer than three people is not shown to an employee.
- "Active time on tasks" is a sum of the active seconds of sessions; it is read, never written, and feeds no attendance or payroll figure.
- CSV export for managers and admins, safe to open in a spreadsheet.
- Contract: `contract-m7.md`.

### M9 as built

- Every screen of the feature was gone through on the dashboard, the portal and the tracker window: light and dark, English and Arabic, 1500, 1280, 980 and 390 wide, by script and by eye, then again on the real server with invented data.
- The rules that became clearer are in DESIGN.md: the header with many views, press areas of 44 px, field edges, long names, headings, motion.
- M8 was not started. Nothing of the old projects, tasks or points was removed or hidden.
