# Spec 023 — Auction houses

Agreed with the owner (Zeeka) on 27 Dec 2026. This replaces the task points and
auctions feature of `specs/013-task-points-auctions` and the project Kanban
boards. Where this spec and spec 013 disagree, this spec wins.

Words used here: **house** = auction house; **manager** = a manager of a house;
**admin** = company admin or HR; **acceptor** = a person named to accept work.

## 1. Principles

1. Everything is configurable and optional. Rules live in settings, not code.
   Changing a rule must never need a code change. Only the task title is fixed
   as required.
2. Settings have three layers; each overrides the one above:
   company defaults → house settings → single task.
   When a manager changes a setting on a task, he chooses "this task only" or
   "save as the house default".
3. Every employee action is available in the desktop application, the employee
   portal and (for managers and admins) the dashboard. The desktop application
   is the main place employees work; the portal is rarely opened.
4. Points are recognition only. They never affect attendance, hours or payroll.
5. The user interface must be impressive, not a plain admin panel. See plan.md,
   milestone M0.

## 2. Auction houses

- A house is the parent of its tasks. Admins create houses and choose the teams
  in them.
- A house holds one team or several. A team may be in several houses at once
  (example: AI house, Design house, and a shared AI + Design house). A General
  house open to every employee is expected.
- A house has one or more managers. A person may manage several houses.
- Admins see and configure every house, task and bid. Managers see and
  configure only their own houses. Admins can edit any house's settings.
- Each house has its own Kanban board of its tasks by stage (available, taken,
  in progress, submitted, under review, done; column names and order are
  settings). An employee sees his own work on it; a manager sees the house.
- By default every active member of every team in the house may bid on a task.
  The manager may narrow one task to chosen teams or chosen people.

## 3. Tasks

- Only the title is required. Description, photos and attachments, metrics,
  deadline, and everything else are optional, subject to the house's settings
  for which fields are shown and which are required.
- Every task carries points. There are no tasks without points.
- All task settings of the current system are kept: dependencies, checklist,
  comments, attachments, labels, priority, time estimate, blocked and unblock,
  activity log.
- Metrics: each house defines its own list (name, order, active). Each metric is
  scored 0 to 10 on a task. Metrics are information for bidders only; they do
  not calculate or suggest points.
- Deadline: set by the manager, with a "negotiable" tick. If negotiable, a
  bidder may propose an earlier or later deadline, with no limit, and explains
  why.
- Points: the manager sets a minimum and a maximum.
- The manager may assign a task directly to a person without an auction, with a
  points value.

## 4. Bidding

- Sealed. A bidder sees the task details and the number of people competing,
  and nothing else. Only managers and admins see who bid what.
- One bid per employee per task, final once sent. He may withdraw, and then
  cannot bid again on that task.
- A bid holds: points (not above the maximum, not below the minimum), a proposed
  deadline when the deadline is negotiable, and a proposal (text, link,
  attachment) to convince the manager.
- Auction length is a setting. The manager is reminded when it closes.
- The manager chooses the winner after reading bids and proposals. The lowest
  bid does not win automatically. Choosing a bid that is not the lowest needs a
  written reason.
- Winners and losers are both told the result.

## 5. Bulk tasks (example: 1,000 photos)

- The manager sets a unit, a minimum and maximum points per unit, and the
  smallest and largest quantity one person may take.
- An employee bids a quantity and a price. The manager approves bids and may
  accept several until the units run out.
- Units nobody takes: the manager may put them back in the auction as smaller
  lots or assign them directly.

## 6. Split tasks (example: website → header, footer, templates)

- The manager may split a task into parts. Each part has its own minimum and
  maximum points and may have its own deadline. Description, metrics and
  acceptance chain come from the main task unless changed on the part.
- An employee may bid on one part, several parts, or the whole task (one total
  price).
- The manager sees all bids side by side and either awards the whole task to
  one bidder or awards each part separately.

## 7. Routine tasks

- A routine task is an umbrella with versions. The manager republishes it by
  hand; the new version copies the last settings and the manager may edit the
  task details before publishing.
- Statistics are kept per version and combined for the umbrella.

## 8. Helpers

- The winner may add helpers from the same house and share his points by
  percentage.
- Each helper must accept his share. The manager is notified and does not
  approve.

## 9. Delivery, acceptance and tickets

- Each house has a default acceptance chain, editable per task: ordered steps,
  each a named person (employee or admin). The manager's acceptance is always
  the last step. Example for AI: tester, then manager. Design and coaches:
  manager only for now, with the option to add another acceptor.
- A named employee acceptor has a "waiting for my review" list in the desktop
  application and the portal.
- The employee submits the work with documentation. Points stay pending until
  the chain is complete, then are posted.
- Bonus and the creativity options remain, fully configurable (on or off,
  maximum percent, reason required or not).
- Tickets: when an acceptor finds a problem he opens a ticket inside the task.
  The task returns to the employee. He marks tickets fixed and resubmits. Only
  the person who opened a ticket closes it. Acceptance needs zero open tickets.

## 10. Time on a task

- Time tracking is not tied to tasks. The tracker runs with no task selected,
  because an employee may work on something outside the published tasks. The
  "General Work" fallback project and task are removed.
- An employee may select one of the tasks he holds as "working on this now".
- At submission the acceptors see the time tracked on the task and the
  screenshots taken while it was selected.

## 11. Failure, strikes and bans

- Failure (example: took 100 photos and did not deliver): no points; the work
  returns to the manager, who may edit it, then assign it directly with points
  (seeing who bid on it before) or put it back in the auction.
- Strikes are given by a manager, by hand, with a reason. Nothing gives a
  strike automatically, including a missed deadline.
- Strikes count across all houses. At the configured number (default 3) the
  employee is banned from bidding in every house.
- Only admins lift a ban. Lifting it resets his strikes to zero.
- A banned employee keeps and finishes the work he already holds.

## 12. Points, leaderboard and statistics

- One overall balance per employee, with a breakdown per house. Balances start
  at zero; nothing is carried over from the old feature.
- Leaderboard: per month with navigation between months, and all-time; per
  house and company-wide; a podium for the top three and the full ranking.
- Statistics page, built to show who is really working, who is on track and who
  is not: each employee against the average (below, on, above, far above); a
  month-by-month timeline against the average line; and supporting measures so
  points are not read alone: tasks won and completed, on-time rate, returns and
  tickets, strikes, bids placed against bids won, tracked time on tasks. Export.

## 13. Notifications

- Desktop notifications for at least: a new auction the employee may bid on, an
  auction about to close, result (won or lost), task assigned directly, helper
  share offered, ticket opened or closed, work waiting for my review, work
  accepted and points posted, strike given, ban and unban. Which events notify
  whom is a setting.
- Clicking a notification opens the right screen inside the desktop
  application. This must be verified on a real Windows machine.

## 14. Old system

- All old projects and tasks and their history are deleted for a fresh start.
- Tracked hours, attendance and screenshots are never deleted; they only lose
  their link to a deleted task.
- The existing points feature (`TASK_POINTS_ENABLED`) stays switched on in
  production while this is built. This feature has its own flag,
  `AUCTION_HOUSES_ENABLED`, default off. The owner states no points have been
  posted in the old feature.

## 15. Acceptance scenarios

1. Three houses: AI, Design, AI + Design. A member of the AI team sees AI and
   AI + Design; a designer sees Design and AI + Design; an admin sees all.
2. A task narrowed to the Design team in the shared house is invisible to AI
   members.
3. Sealed bid: two bidders each see "2 competing" and neither sees the other's
   bid. A second bid, and a bid after withdrawal, are refused.
4. A bid below the minimum or above the maximum is refused.
5. Manager awards a non-lowest bid: refused without a reason, accepted with one.
   Both bidders are notified of the result.
6. Bulk: 1,000 units, three accepted bids of 100, 300 and 200; 400 remain and
   are re-auctioned as a smaller lot.
7. Split: one whole-task bid and separate bids per part; the manager awards part
   by part.
8. Routine: three versions; statistics show each version and the total.
9. Helper declines his share; the winner's shares must be set again.
10. Chain tester → manager: tester opens a ticket, work returns, employee fixes,
    tester closes, manager accepts, points post once, split by shares.
11. Time and screenshots for the task are visible to the acceptors.
12. Tracking starts and runs with no task selected.
13. Failure returns the work to the manager with previous bidders visible.
14. Third strike bans bidding in every house; current work continues; a manager
    cannot lift it; an admin can, and strikes reset.
15. A manager changes a metric on one task "this task only"; the house default
    is unchanged. The same change "as house default" appears on the next task.
16. Leaderboard for last month differs from all-time; the statistics page places
    an employee relative to the average.
17. With `AUCTION_HOUSES_ENABLED` off, nothing of this feature is visible and
    the existing system behaves as before.
