# Contract M7: points, leaderboard and statistics

Adds to the contracts before it. No migration: everything is read from `task_point_entries`, awards, bids, deliveries, tickets, strikes and
the time already counted. Shapes: `model/types.ts` (section "points, leaderboard and statistics", `MyPoints`, `EmployeeStatus`). Look:
`design/prototype/src/points.tsx`, `DESIGN.md`. **Points are recognition only. Nothing here is read by attendance, payroll or accrual, and nothing here writes.**

## Periods

A month is `yyyy-mm` in the company's time zone (the one `auction_points.py` uses), or `all`. Without one: this month. A malformed or future one is 422 `BAD_PERIOD`. Only entries with a `house_id`
count, by the moment they were posted. Balances start at zero; the old feature's points are never in them.

## Routes

| Dashboard | Portal and tracker (`/employee/…`, `/agent/…` as the other employee routes) | |
|---|---|---|
| `GET /auction-houses/leaderboard?period=&house_id=` | the same | `Leaderboard` |
| `GET /auction-houses/statistics?period=&house_id=` | `…/statistics?period=&house_id=&everyone=` | `Statistics` |
| `GET /auction-houses/statistics/{employee_id}?period=&house_id=` | the same | `PersonStatistics` |
| | `…/points` (extended), `…/points/history?before=` | `MyPoints`, `PointHistory` (20 at a time) |

`services/auction_leaderboard.py`, `auction_statistics.py` (split when needed), `api/v1/auction_performance.py`; rules in `domain/auction_houses/performance.py`, shared with M5.

## Who sees what

- Leaderboard: `leaderboard.visible_to` of each house. Managers see their houses and admins every house, whatever it says. An employee sees the houses they take part in, or have points in, that show it to everyone; the
  company-wide board needs the company's value to be `everyone`, else only houses can be chosen. A manager's company-wide board covers every house shown to everyone
  and their own. Houses kept from the reader are left out of the totals and counted in `left_out`. A house not in `houses`: 404.
- Statistics about everyone: `statistics.visible_to` in the same way. Own statistics: `statistics.own`; with it off for every house, and no house showing everyone's, the page is gone (`EmployeeStatus.statistics` false; `statistics_all` alone is enough to open it, with `everyone=true`), with it off for one house that house is left out.
- Colleagues (an employee reading someone else) never get `bids`, `strikes` or `tracked_seconds`: null. `won` stays, since awards are public. An employee reading someone else where statistics are for managers only: 404.
- An employee's own page shows an average only when at least 3 people have points in it (people without points never count here, whatever `statistics.average_over` says), or when they may see the leaderboard of that house anyway.
  Otherwise `average`, `ratio` and `band` are null: with two people the average gives away the other one.

## The numbers

- Rows of the leaderboard: people with points in the period, active or not. Equal points share a place (1, 2, 2, 4); then by name, so the order never jumps.
  `moved`: place in the month before minus place now, over the same houses.
- Rows of the statistics: everyone who takes part in a chosen house now, also with zero, and anyone else with points in the period. That is how the page shows who is not working.
- Average of a house: its points in the period over the people who count (`statistics.average_over`: with points, or everyone who takes part). Nobody counts: null.
- `statistics.average` = `house`: one house chosen: that house's average. Every house: the averages of the person's houses, weighted by where they earned
  (someone with 50 in A and 5 in B is compared with 50/55 of A's average and 5/55 of B's); nobody is punished for helping a second house. Without points: the
  plain mean of the averages of the houses they take part in. `company`: the average over all chosen houses together.
- Bands from the ratio in percent, unrounded: from `far_above`; from `above`; under `below`; else on average. One house: that house's values; else the company's. If the saved values cross (`above` over `far_above`), the higher band wins.
- Measures of a period: bids sent and not withdrawn; of the bids sent in the period, how many won, also when the award came in a later month (a bid that won several parts counts once, so `won` is never more than `bids`); work accepted as its holder; on time and with a deadline, as `performance.py` counts them; hand-ins sent back; tickets opened on their
  work; strikes given and not cancelled; active time on tasks (below). Over the chosen houses, except strikes in the company-wide view, which count everywhere.
- `tracked_seconds` is shown as "Active time on tasks": active minus deducted time of the sessions that started in the period. It can be lower than on the task page, which adds the idle time inside the shift, because that is rebuilt day by day for one person and cannot be read for a month or a whole company.
- The points of the ledger are exact. Averages have two decimals. Screens never round points.
- Fixed number of queries for each page, whatever the number of people, months or houses.
- The veil of M5 is about the price of one piece of work. Totals of months are not veiled; `PersonStatistics` and the leaderboard name no task.

## Export

The dashboard makes the CSV from the rows on screen: `model/statistics-csv.ts`, pure and tested. UTF-8 with BOM, the reader's language, exact numbers, and a cell that starts with `=`, `+`, `-`, `@`, tab or
return gets a leading `'`. The file name holds the period and house, no person. Employees have no export.

## Screens

- Leaderboard on all three surfaces: full banner, month back and forward, "All time", houses, the stage, the full ranking, the reader's own row marked. Confetti plays once for each opening of the screen, and not at all under reduced motion.
  Fewer than three people: only the places that exist. Nobody: a drawn empty state that says what fills it.
- Statistics (dashboard): tiles with change, where everyone stands (ahead, on track, behind), the bars from the average line, one person with timeline against the average and measures, every measure in a table, export.
- My statistics (portal, tracker): the same, for oneself; with `statistics_all`, a switch to everyone.
- My points: balance, this month, pending, best month, by house, history with "Show more", `Standing` from M6.
- Tabs and menu items appear only when the reader may open them.

## Who writes what: as in contract-m5.md. `kit/**` stage, medal, confetti and chart parts belong to B; C uses them from `kit/`.
Shared screens (leaderboard and the person view of statistics) live in `performance/**`, written by B; C mounts them with its client.
