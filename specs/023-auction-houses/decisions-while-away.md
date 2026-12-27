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
