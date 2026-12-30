# Switching on auction houses: your checklist

Work from top to bottom and tick as you go.

**This version no longer has the old projects and tasks (M8).** From the moment it is deployed until you turn auction
houses on in step 3, nobody has any task. Time, attendance and screenshots go on as usual. So do steps 1 to 3 in one
quiet hour. The whole order is:

1. Back up the live database (step 1).
2. Deploy `feat/023-m8-remove-old`, once you have merged it (step 1).
3. Turn auction houses on (step 3), and set them up (steps 4 to 8).
4. Check that the trackers are updated (step 9).
5. Run the dry run and read the counts (step 10).
6. Run the deletion (step 10).
7. Merge and deploy `feat/023-m8-drop-old-tables`, which drops the old tables (step 11).

Stay at 3 for as long as you like. Nothing old is deleted before you do step 10 yourself.

## 1. Before you deploy

- [ ] The full test run has passed (`final-test-run.md`). The report of a run names its commit. If `main` has moved since, run it again.
- [ ] You have a fresh backup of the production database, and you know how to restore it.
- [ ] Run the nine migrations **before** the new backend starts, even if the feature stays off. The new code reads
      the new columns either way. The new columns do not disturb the old backend (tried at each of the nine).

| Order | Migration | Adds |
|---|---|---|
| 1 | `20261227_000094` | Houses, settings, house tasks. A task may have no project |
| 2 | `20261228_000095` | Auctions, bids and awards |
| 3 | `20261229_000096` | Helpers' shares, handing in, acceptance, tickets |
| 4 | `20261230_000097_lots` | Bulk and split tasks |
| 5 | `20261231_000098` | Routine tasks |
| 6 | `20270101_000099` | Work taken back, strikes and bans |
| 7 | `20270102_000100` | Comments a manager shows to the person doing the work |
| 8 | `20270103_000101` | A mark on dashboard accounts that keep their own sign-in beside the linked employee's |
| 9 | `20270104_000102` | Task requests from employees |

From `backend`, with the production settings:

```
python -m alembic current            # expect 20261230_000098
python -m alembic upgrade 20261230_000098:head --sql   # prints the SQL, changes nothing
python -m alembic upgrade head       # runs all nine, in order
python -m alembic current            # expect 20270104_000102
```

If the first line shows another number, stop and ask: `main` has moved, and the order has to be checked again.

- [ ] **Look for connections that would block the migrations**, just before the deploy: an open database window, a report or
      a backup that is still running. This should show no line:

```sql
SELECT pid, usename, application_name, state, now() - xact_start AS open_for, left(query, 80)
FROM pg_stat_activity WHERE xact_start < now() - interval '10 seconds' AND pid <> pg_backend_pid();
```

- [ ] **If the deploy says `MIGRATION FAILED`**: it has put the old code back and started the API on it, so everybody can go on
      working. It never downgrades the database. Read the lines it prints: `DATABASE_REVISION`, `FAILED_MIGRATION` and
      `MIGRATION_LOG`. With "lock timeout", close the connection that was in the way and run the deploy again. With any other
      error, have the migration repaired first. The next deploy carries on from that revision.
- [ ] **If it says `THE OLD CODE COULD NOT BE PUT BACK`**: somebody changed a file on the server by hand. The API stays stopped
      on purpose. Look at `git status` in `/var/www/khalidouapp`, save those changes, run
      `git reset --keep <the commit it prints>`, then `systemctl start khaliduo-api khaliduo-healthcheck.timer`.

**The order of the release.** The portal goes first, then the tracker:

- [ ] **First the backend, the dashboard and the portal**, together, with the feature still off. The deploy script stops
      the API, migrates, and starts the API again. Check that the dashboard, the portal and the tracker open and that
      time is counted. Projects & Tasks is gone from the menu.
- [ ] **Then the new tracker version.** Its Manage houses opens the portal's pages and signs in in a way that only the new
      portal understands. With the old portal it would only say that the screens did not open. Older trackers keep
      working with the new portal, but show nothing about houses.

## 2. Before you turn it on

- [ ] **Emails.** Each manager's dashboard account and employee record should have the same email. The app then links
      them itself. If they differ, link them by hand in step 5.
- [ ] **Team leaders** are set for each team in Khaliduo. The app suggests them as house managers.
- [ ] Choose a quiet hour, and tell the managers.

## 3. Turn it on

- [ ] Set `AUCTION_HOUSES_ENABLED=true` in the backend's environment on the server, then restart the backend.
      A line `TASK_POINTS_ENABLED` may stay or go. Nothing reads it any more.
- [ ] Sign in to the dashboard as a company admin. **Auction houses** is in the menu. Nobody else sees it until a
      house exists.

## 4. Check the company rules first

**Auction houses, Settings, Rules, Company.** Every house follows these until it sets its own. Look at these first:

| Section | Rule | Starts as |
|---|---|---|
| Auction | Auction length | 24 hours |
| Auction | Managers and admins may bid too | Off |
| Award and workload | Ask why when the lowest bid does not win | On |
| Award and workload | Open tasks one person may hold | No limit |
| Award and workload | When a bidder is at the limit | Warn; the manager can go on with a reason |
| Task requests | Employees can ask to do a task | On |
| Task requests | The employee confirms the terms | Only when the manager changed something |
| Task requests | Work on it while the request waits | On |
| Task requests | Requests one person may have waiting | No limit |
| Task requests | Someone banned from bidding can still ask | On |
| Helpers | Least the winner keeps | 10% |
| Acceptance and tickets | Who accepts, in order | Empty: the managers of the house accept |
| Acceptance and tickets | Documentation when submitting | Required |
| Acceptance and tickets | Employees who accept see the task's screenshots | Off |
| Bonus and creativity | Largest bonus | 20% |
| Strikes and bans | Ban from bidding at | 3, for the whole company |
| Strikes and bans | Who may give a strike | House managers. Only admins lift a ban |
| Leaderboard and statistics | Leaderboard | Everyone |
| Leaderboard and statistics | Statistics about everyone | Managers and admins. Each person sees their own |
| Leaderboard and statistics | Far above average from | 150%, then 115% and 85% for the next two |
| Board columns | Keep finished work on the board for | 30 days |
| Board columns | Cards shown in a column | 10, from 5 to 30. The rest is behind **See more** |

- [ ] **Metrics:** name the ones you score tasks by.
- [ ] **Board columns:** names and order.
- [ ] **Team crests:** colour and shape of each team. Every team already has one.

## 5. Accounts

- [ ] Open **Settings, Accounts**. Under "Not linked to an employee", link each account to the person who uses it.
      An outside admin who is nobody's employee can stay unlinked.
- [ ] Linking and unlinking change no sign-in. The account keeps its name, email and password for the dashboard, and
      the employee keeps theirs for the portal and the tracker, also when the two emails differ.

## 6. The General house

- [ ] **Settings, Houses, New house.** Name it General / الدار العامة.
- [ ] Turn on "Open to every team, including new ones". People in no team are included.
- [ ] Choose at least one manager. All team leaders are listed first; search finds anyone else.
- [ ] Press **Create the house**.

## 7. The team houses

For each one:

- [ ] Name it, tick its teams, choose the managers. The leaders of the ticked teams come first.
- [ ] Open its rules only if it needs something different from the company.
- [ ] Tell each manager where to go. With a dashboard account: **Auction houses** in the dashboard. Without one: the
      employee portal, the tab with their tasks, **Manage houses**. There is no new password.

Start with one team house for a few days if you prefer. The others can follow.

## 8. Check with people

Use one small real task, two employees and one manager.

- [ ] Publish it. Both employees see it and send a bid. Neither sees the other's points, only how many people bid.
- [ ] Award it. The winner hears about it, works on it, adds a helper, and the helper accepts the share.
- [ ] Hand it in, open a ticket, answer it, accept the work. The points in **My points** are exactly the ones agreed.
- [ ] **A task request.** An employee asks for a task from **My work** and works on it while it waits. The manager opens
      **Requests**, changes the points, and the employee accepts. The task is on the board, marked "Requested". Then
      decline another one: the time stays in the person's hours, without a task.
- [ ] **A tracker that was not updated** still shows its old task screens, empty. Creating or changing an old task there
      answers "Update Khaliduo". Its time, attendance and screenshots go on as usual.
- [ ] **A manager without a dashboard account** opens Manage houses from the portal, sees only their own house, and
      goes back. If they type another dashboard address, they are asked to sign in.
- [ ] **The same manager in the tracker:** Work, then **Manage houses**. The manager screens open inside the tracker
      window, and **Back to my portal** leads back to Work. This needs the new tracker version, and the portal must be
      deployed first. Files and links to
      other places do not open in there; a line says to use the portal in the browser for them.
- [ ] **A column with more than ten tasks:** press **See more**, filter it, open a task and close it.
- [ ] **Windows notification.** Hide the tracker to the tray and give that person a task. A Windows notification
      appears within about 30 seconds. Click it: the tracker opens on that task. Repeat in Arabic and with the window
      minimised. This has never been tried on a real computer.
- [ ] Start and stop time on a house task, and with no task at all. Hours, breaks and screenshots are as usual.
- [ ] Read the Arabic on a few screens and in the guide (the ? button).
- [ ] Open the pages on a phone.

The longer list for the final test run is at the end of `final-test-run.md`.

## 9. Check that the trackers are updated

- [ ] Publish the new tracker version, and wait a few working days.
- [ ] Dashboard, **Devices**: the installed version of each computer is the new one. Old versions keep counting time and
      need nothing from you, but their people cannot see their work in the tracker.

## 10. Remove the old projects and tasks

This cannot be undone. You run it by hand, on the server. No deploy ever runs it.

- [ ] Auction houses are on, and nobody needs the old tasks any more, not even to read them.
- [ ] Take a **fresh backup** of the live database, and of the attachments folder. The dry run prints where it is.
- [ ] Choose a quiet hour. The API may keep running. With 200,000 sessions the deletion took 33 seconds on a test computer;
      while it runs, changes to those old rows wait. House work goes on.
- [ ] **Dry run.** It only counts:

```
cd /var/www/khalidouapp/backend
../venv/bin/python -m app.cli.remove_old_tasks --company "The exact company name"
```

- [ ] **Read the first lines and the counts.** The database and the company must be the right ones. Projects and tasks should
      be about what you remember. "Would stay" is the number of sessions, screenshots and meetings that lose only the link.
- [ ] If it says **REFUSED**, it also says why, and nothing was changed:

| Reason | What to do |
|---|---|
| Auction houses are off | Turn them on first (step 3) |
| Old points were posted | Stop. It prints them. It has to be decided first what should happen to them; the command never deletes points |
| Other rows still name an old task | Stop. It names the table. It never empties something it does not know |
| Work is still being recorded on an old task | That person stops and starts the tracker, then run it again |

- [ ] **The deletion**, only when the counts are right:

```
../venv/bin/python -m app.cli.remove_old_tasks --company "The exact company name" --confirm DELETE-OLD-TASKS
```

- [ ] It ends with what was deleted and what lost its link. Keep that text. Attachment files it could not delete are listed;
      the rest is complete all the same.
- [ ] If the connection drops while it saves, run the dry run again. It says whether anything is left.
- [ ] Open Timesheets and Payroll for a past month. The figures are the ones from before. Old work now says "No task".
- [ ] Repeat for every other company in the database, if there is one. The next step refuses while any old row is left.

## 11. Drop the old tables

- [ ] Take one more backup.
- [ ] Merge `feat/023-m8-drop-old-tables` and deploy as usual. It holds one migration, `20270105_000103`.
- [ ] If old rows still exist, that migration refuses and says to run the command first. The deploy then puts the
      previous code back, and everything goes on working.

It has no hurry. Khaliduo runs the same with the empty old tables and without them.

## 12. Turning it off again

Set `AUCTION_HOUSES_ENABLED=false` and restart the backend. **Do not take the migrations back**: that is not needed,
and once there is data most of them refuse, because it would be lost.

What happens then:

- The houses disappear from the dashboard, the portal and the tracker. Managers without a dashboard account go back
  to being ordinary employees.
- **Nobody has any task.** The old projects do not come back: their screens are gone. People work with "No task".
- Nothing is deleted. Houses, tasks, bids, points, strikes and settings wait and are there when you turn it on again.

What stays behind while it is off:

- **Hours and screenshots** of house work stay and count as always.
- **House notices** already sent are hidden from the notice lists.
- **Running time** on a house task keeps running until the person stops it.
- **Auctions** whose time runs out are closed when you turn it on again. Extend them first if they should go on.

Accounts linked to an employee stay linked.

To get the old projects back you would have to deploy the version before this one, and that only helps before step 10.
