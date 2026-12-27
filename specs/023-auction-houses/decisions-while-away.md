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
