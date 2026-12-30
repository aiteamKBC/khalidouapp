# Decisions taken while the owner was away

Started 28 Dec 2026. Each entry says what was chosen, why, and how to change it.

## Blocked or skipped

Nothing so far.

## Side panels found and converted

| Where | What it was | What it is now |
|---|---|---|
| Prototype, house board | Task details slid in from the side | Centred pop-up |
| Product, dashboard house board (`components/TaskPanel.tsx`) | Task details, with publish, edit, assign, shares, skip and archive inside it | Centred pop-up |
| Product, portal and tracker "My work" (`employee/MyWork.tsx`) | Task details, handing in and tickets | Centred pop-up |
| Product, portal and tracker notices (`employee/Notices.tsx`) | The list of past notices | Centred pop-up, narrower |

Already centred, so not changed: the question box (`components/Ask.tsx`) and the enlarged screenshot
(`review/Shots.tsx`).

## Choices

1. **Old screens keep their own panels.** The old projects and tasks pages, and the dashboard's own phone menu, are
   not part of this feature, and you asked for the old screens not to be changed. They go or stay with M8.
2. **"My points" has the compact header.** You limited the full banner to the house list, the leaderboard and
   statistics. The balance is still a very large figure, directly under the header.

## M6: failure, strikes and bans

| Choice | Why | How to change it |
|---|---|---|
| A bid sent before a ban is set aside. It cannot be chosen while the ban lasts and counts again if an admin lifts the ban before the award. | A ban must work at once, and a lifted ban should not cost someone a bid they already sent. | Company setting `strikes.open_bids`: set aside (default) or still count |
| A banned person can still be given work directly and can still be a helper. | The spec bans bidding only. Direct work is the manager's own decision, and the form says that the person is banned. | A new setting would be needed |
| Managers see how many strikes anyone in their houses has, and the full reasons of strikes given in houses they manage. Admins see everything. | The number counts across houses, so a manager needs it. A reason written in another house is that house's business. | `strikes.reasons_visible_to`: the house that gave it (default) or every manager |
| An admin can take back one strike that was a mistake, with a reason. A lifted ban still resets everything to zero. | Without it a mistake could only be undone by waiting for a ban. | Not a setting |
| Changing the number for a ban does not ban or free anyone by itself. It counts from the next strike. | Nobody should be banned because a number in the settings changed. | Give a strike, or lift the ban |
| Nobody gives a strike to themselves or removes their own strike or ban. | Same rule as for points and assignments. | Not a setting |
| Taking work back needs a written reason, and the person reads it. | Fair to the person, and the next manager knows what happened. | Setting `failure.reason_required` (on by default) |
| When work is taken back, helpers' shares end too and nobody gets points. | Spec section 11: no points. | Not a setting |
| Strikes stay in the history after a lift. | They explain an earlier ban. They no longer count. | Not a setting |

## M5: routine tasks and hidden points

| Choice | Why | How to change it |
|---|---|---|
| Hidden points begin when a new version or the rest goes to auction. A manager can still read old points before that and bid afterwards. | Before the auction there is nothing to bid on, and managers need the figures to run the house. | Keep managers unable to bid in that house (the default), or say so and I add a longer hiding period |
| The percentages of helpers stay visible while the points are hidden. | They do not give the price away. | Not a setting |
| A manager whose view is hidden also cannot accept that work, change its points or shares, or decide about what is left. | They would be deciding about an amount they cannot see. Another manager or an admin does it. | Not a setting |
| An archived last version never blocks the next one. | It will never be finished. | `routine.overlap` decides only about running versions |
## M7: points, leaderboard and statistics

| Choice | Why | How to change it |
|---|---|---|
| The approved round 2 screens are the design. Added: the exact band on every line, people without points, empty stage, private houses. | You had already approved them. | |
| The average counts people who got points in the period. People without points are still listed, as below average. | In the General house everyone takes part, so counting all would push the average to almost nothing and everybody would look ahead. | `statistics.average_over`: with points (default) or everyone; company or house |
| Across several houses a person is compared with the averages of their own houses, weighted by where they earned. | A plain sum would punish someone who helps a second house. | `statistics.average`: house (default) or company |
| An employee sees an average only when at least 3 people count in it, unless the leaderboard of that house is open to them anyway. | With two people the average gives away the other one. | Fixed privacy rule, not a setting |
| If statistics are opened to everyone, colleagues do not see each other's strikes or tracked time. | Those are private matters between a person and their managers. | Fixed privacy rule, not a setting |
| A house that hides its leaderboard is left out of the company board for those who may not see it, and the board says so. | Otherwise its points could be worked out from the total. | `leaderboard.visible_to` |
| The manager who may still bid still sees the monthly leaderboard. | It shows monthly totals and names no task. | `leaderboard.visible_to` does not cover this; it would need a new rule |
| Equal points share a place. | Neither person earned a lower one. | Not a setting |
| Only managers and admins can export, as a CSV file for Excel. | The file holds everyone's numbers. | Not a setting |

More M6 details:

- A manager who is banned from bidding still sees sealed bids like any manager who may bid, because the ban may be lifted. They can choose to read the bids, which ends their right to bid on that task.
- Seeing who bid before, on work that came back, counts as reading the bids: that manager cannot bid on that work later.
- Helpers are told that their share ended when work is taken back, but not the reason. The reason is for the holder and the managers.

## Fixes of 28 Dec 2026

| Choice | Why |
|---|---|
| An account is unlinked when it has no employee record. It is refused only if an active employee has the same email. | An outside admin with no employee record has no own bids or own work, and should still manage. |
| "Managers may bid" is blocked by the named managers of the house. Unlinked company admins are listed in the warning but do not block it. | One admin who never signs in would otherwise block every house. Their own person still cannot bid. |
| It is also checked for the company, for a house that goes back to following the company, and when a manager is added. | Otherwise the rule could be turned on in a roundabout way. |
| Signing in to the dashboard links an account to the employee with the same email. The warning says so. | The app already does this; nothing new to learn. |
| A person with two different emails cannot be found. | Nothing in the data connects them. Check the managers' emails before the feature is turned on. |
| Colleagues still see how many bids somebody won. | Awards are public in the house. |
| Where managers may bid, notices to managers leave out points. | An old notice could name the price of an earlier version to somebody about to bid. |

## House managers from the employees, 28 Dec 2026

**How a manager without a dashboard account gets in.** Team leaders today get a dashboard account that sees only
their teams, with a password of its own. You asked for no new password and nothing else of the dashboard, so I did not
use that. Instead the employee portal has a **Manage houses** button. It opens the same manager screens with the sign-in
the person already has, without the dashboard's side menu. Only the auction house routes accept that sign-in. Inside,
an account that cannot sign in anywhere stands for the person, so history, bids and rights work as for any manager.

| Choice | Why |
|---|---|
| Somebody with a dashboard account manages in the dashboard, not from the portal. | You asked for it, and one person with two ways in would see two notice lists. |
| Choosing an employee whose dashboard account has the same email links the two at once. | Signing in does exactly this already. |
| Whoever later gets a real dashboard account keeps their houses and history. | The same internal account becomes the real one. |
| A manager taken off their last house loses the button at once. | No house, nothing to open. |
| An older manager whose account is linked to nobody stays, marked "not linked", until an admin links or removes them. | You asked that houses keep their managers. New managers are always employees. |
| Linking and unlinking change no sign-in. The account keeps its own name, email and password, and so does the employee. | You asked for it. The older copying still holds for accounts that were not linked or unlinked by this feature. |
| The same holds when choosing a house manager links an account with the same email. | That link is made by this feature too. |
| An employee cannot be linked to an account while another active, unlinked account has their email. | That other account would be refused at its next sign-in. |
| An account cannot be unlinked while it manages a house where managers may bid. | The rules on own bids would stop working there. |
| After linking, the person cannot start a bid in auctions whose bids their account could read. A bid already sent stays. | The account may have read the bids. Taking away an honest bid would be unfair. |
| Nobody links or unlinks their own account, the owner's, or a higher role's. | The same limits as on the Users page. |
| The tracker shows no manager screens. The way in is the portal. | The tracker window is small, and managing needs the full pages. |
| Notices for such a manager are behind a bell in Manage houses, with their number on the button in the portal. | They have no dashboard to read them in. |

**Returned work, comments and notices**

| Choice | Why |
|---|---|
| Work that came back is closed to a manager only where managers may bid. Opening its price ends their chance to bid on it. | The same choice as for the bids of a live auction. |
| They can still give the work to someone or publish it without opening it. | Otherwise the house would stand still. |
| A comment is private from the moment the work comes back until someone has it again. Comments from before the first award stay visible. | Those are the task's own questions and answers. |
| The tick box to show a comment starts empty each time. | Forgetting it then keeps a secret instead of telling one. |

## Task requests from employees, 28 Dec 2026

The first message was cut off in section 5. The rest came on 28 Dec 2026 and is built: `requests.max_waiting` and
`requests.banned_may_request` are settings, and agreeing follows the house's open-task limit.

| Choice | Why |
|---|---|
| Points may be left empty. The manager then sets them, so the request goes back for a yes. | You asked that only the title is required. |
| Agreeing "as it is" means every term and every rule is the same. A note, or a reason for passing the open-task limit, is not a change. | Neither changes what the employee gets or has to do. |
| A manager may answer again while the employee has not said yes. The employee can only accept the latest answer. | Otherwise a mistake could not be corrected. |
| An employee can take a request back only while it waits. After an answer they accept it or say no. | You wrote "while it waits". |
| Managers see an employee's own request in their list, with the reason why they cannot decide. | A missing request would look like a fault. |
| When the only manager of a house asks, the company admins are told. | Nobody else could answer. |
| A house that refuses requests during a ban, or a full waiting list, stops new requests only. Those already sent stay. | Nobody loses a request they already made. |
| The waiting limit counts per house, and only requests no manager has answered. | It is a house setting, and an answered one no longer waits for the manager. |
| Two notice settings cover the five steps: "Someone asks to do a task" (sent, taken back) and "A request is answered" (agreed, sent back, declined, accepted, refused). | Five separate rows would say nearly the same thing. |
| Where the limit blocks, it is checked again when the employee accepts changed terms. Under "warn" it is not, because the manager already gave a reason. | Several answered requests could otherwise all be accepted past the limit. |
| With the feature on, "Request a task" in the portal and tracker opens the request form. A quick task typed with a project chosen is still made the old way. | The old system stays usable until M8. |
| In the form, everything beyond title, description, files, points and dates is closed under "More about the work". | Only the title is required, and the full form was very long. |
| The open-task limit holds as in an award: a warning with a reason, or a block, as the house set it. | The same rule for the same result. |
| Requests that wait do not count as open tasks and are not on the board. | Nobody holds them yet. |
| Notices never name the points. | Where managers may bid, one could read a price before bidding on related work. |
| After a decline, a no or taking it back, sessions, screenshots and meetings lose only their link to the task. | Your rule. No time, date or state changes, and nothing is deleted. |
| If the person is working on it at the moment it is agreed, the card starts as "in progress", where the house follows the tracker. | The same as for other tasks. |
| Tasks to wait for, and the manager's own files, are added on the board after the agreement. | They would make the answer form much longer. |
| Turning requests off stops new ones. Those already sent can still be answered. | Nobody is left without an answer. |

Known and accepted: a screenshot stored in the same instant as a decline could keep its link to the declined request.
Closing that gap means changing the screenshot code, which you asked not to touch.

## Columns with many tasks, and the tracker window (30 December 2026)

| Choice | Why |
|---|---|
| The first ten cards are the ones with the nearest deadline, then the most urgent. Work without a deadline or priority comes last. | Your order. Equal cards keep the order they had. |
| Managers' boards hold the first cards of each column only; the column's page asks for the rest. All my work, over every house, is not cut. | It has no columns. |
| Overdue counts only work that is still to be handed in. This week is seven days from today. | Handed-in work is not late any more, as on the cards. |
| Somebody's share of a quantity is "bulk". A split task and its parts are "parts". A routine task is found under "routine" and under its other kind. | One task can be both. |
| Kind says "Routine, single" in one column of the list. | One word would hide the other. |
| Where a manager may still bid and must not see a price, ordering by points puts that task last both ways. | Its place would give the price away. |
| The filters offer only people and labels of the reader's own list. An employee cannot tell from them that there is more. | Same scope as the board. |
| The last view (cards or list) is remembered per person on that device, not on the server. | It needs no new data. |
| **My work** offers the house's crest also to someone in one house. | They had no way to open the board of their house, so no columns. |
| A house manager without a dashboard account gets **Manage houses** in the tracker. It shows the portal's own manager pages inside the tracker window, signed in by the one-time link that already opens the portal. | One set of manager screens, no second sign-in and no new right on the server. |
| That view can load only the portal's sign-in and the auction houses, has no access to the tracker, may not open windows, and forgets everything when it closes. | It is a web page inside a program that can take screenshots. |

## Manage houses in the tracker, made safer (30 December 2026)

| Choice | Why |
|---|---|
| Files and new windows are refused in there, and a line says so: "Links and files open only in the browser." | You asked for no other address, window or download. Before, a click on a bidder's link did nothing and said nothing. |
| The one-time sign-in goes after the `#` of the address. | A browser never sends that part, so it is in no server's log. |
| When the page does not load, the tracker's log gets the number of the error only. | The full message repeats the whole address, with the sign-in in it. |
| The view closes the moment signing out starts. | The next person at that computer must not see it. |
| A page still opening after 45 seconds is treated as failed, with **Try again**. | A connection that dies half way tells nobody. |
| A page that closes itself leads back to Work. | It left an empty space before. |
| If the tracker's own window crashes after Manage houses was open, it loads again by itself. | It would stay blank until a restart. Time is counted elsewhere and goes on. |

## Migrations and the deploy (30 December 2026)

| Choice | Why |
|---|---|
| A migration waits at most 5 seconds for a table (`MIGRATION_LOCK_TIMEOUT`). It holds for all of Khaliduo. | You asked for a limit. The API is stopped meanwhile, so waiting is an outage. |
| The old code comes back after any failure before the migrations are done, not only after a failed migration. | A failed download of packages left the new code on the server for the next restart. |
| Files changed by hand on the server are never overwritten. The API then stays stopped. | They may matter, and the wrong code must not start. |
| The fourth migration is called `20261230_000097_lots`. | `main` got a migration with exactly that number on the same day. |
| The gate's list of required tests now names seven tests as they are called today. | Survey storage and exams were rewritten on `main` in December and the list was not. A full gate run could not pass on `main` either. No test was changed, and one more was added to the list: the lock after wrong exam codes. |
| The test database does not wait for the disk. | It is thrown away after each run. Waiting caused the stall. |

## M8, removing the old projects and tasks (31 December 2026)

| Choice | Why |
|---|---|
| The migration that drops the old tables has a branch of its own, `feat/023-m8-drop-old-tables`, one commit after this one. | A deploy runs every migration it finds. This one would refuse until you have run the command, and the deploy would put the old code back. |
| The code runs on the database before and after that migration. | You decide when, or never. |
| With auction houses off nobody has any task. | There is no other task system left. Hours and screenshots go on. |
| Old rights that were saved for a person stay in the database and do nothing. | Changing people's saved rights is not needed. |
| Until the command has run, time recorded earlier still says the name of its old task. New time is never linked to an old task. | The rows are still there. After the command it says "No task". |
| A tracker that names an old task starts and goes on without a task. It is never refused. | A task must never cost anybody time. |
| `/agent/task-notifications` no longer gives house notices. | Trackers read them at the house address too and would show each one twice. |
| The deletion is checked with the database's own count of rows added, changed and deleted, table by table, before it is saved. | Counting rows before and after would be wrong on a live site, where people keep working. |
| It also refuses when a table it does not know names an old task. | Such rows would be deleted along without a word. |
| "Assigned tasks" on the employee page leaves out finished work. | It says "currently assigned". |

## Settings checked against the server

Every one of the 104 settings is used. How some of them read:

- "Smallest" and "largest quantity per person" and the "usual unit" fill in the publish form. What the manager then publishes is what counts for that task, because these rules may be changed per task.
- "Show each bidder's open tasks" hides the count in the bid comparison. When a limit on open tasks is set, the room left is still shown, because the manager cannot award without it.
- "Result" notices to managers now also cover a cancelled auction.
- The next version of a routine follows the rules saved on the version before it, also for metrics that only that task has.

## Found in the existing app, not changed

- On an employee's first portal visit of the day, two requests at once can both write that day's attendance row, and
  one of them answers 500 (`calculate_daily_attendance` in `backend/app/services/attendance.py`). It is attendance
  code, so it was left alone. It needs its own fix.
- `tests/test_job_descriptions.py::test_list_counts_filters_bulk_send_and_csv` fails on `main` too.
