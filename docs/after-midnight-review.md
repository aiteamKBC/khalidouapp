# Work after midnight

The default remains calendar days. In Tracking settings, schedule a future
first work date. The suggested cutoff is 05:00 and the longest permitted
gap is 30 minutes. A scheduled overnight end and the next shift start take
precedence. Only work intervals move. Idle, absence and the gap itself are
never granted as work. Flexible schedules stay on their calendar day.
A zero cutoff disables carry. The rule for the earlier date controls each
boundary. A later policy can stop future carry without rewriting old dates.

The raw ledger, capture timestamps and desktop recovery remain on calendar
dates. A query on an earning date also considers adjacent evidence. The
agent display follows the server while the continuation is current. On a
disconnected client, wait for a fresh projection before interpreting the
counter across a boundary. Review partial approvals and manual corrections
before closing payroll. Do not backfill or silently recalculate closed runs.

## Original comparison notes

No production setting, migration or accounting change is active on this branch. A session still closes at local midnight under rule 7. The preview is distinct from a release and makes no adjustment to an employee record.

## Decision to make

Some early sessions begin by automatic start. Testing only the daily rollover label misses those continuations. The alternative in this preview follows actual worked spans and their gaps. It does not infer work from an idle computer, the time of a fingerprint punch, the length of an open session or a calendar date alone.

* Compare the wider proposal (any prior calendar-day work, up to 05:00) with a continuation (each gap at most 30 minutes, stop at 05:00 or a new shift). The threshold is a proposal. A fixed overnight schedule has precedence over the proposed cutoff. Flexible days and time-zone changes are excluded from reassignment. Check short gaps that straddle scheduled starts with a manager before enabling anything.
* Close one date and open the next using absolute instants. Local boundaries must account for 23- and 25-hour days. The boundary is exclusive. A 00:00 cutoff disables carry.
* Both comparisons remove pre-arrival idle, including manual pauses, from eligible idle and subsequent cover on fixed days. Meeting cover starts at the corrected or qualifying arrival when one exists. An approved meeting without any tracked arrival is independent evidence under existing policy. A silent open session cannot establish attendance.
* A shorter idle window may remove paid idle grace previously applied to late minutes. Keeping the raw late amount unchanged does not guarantee the same payable total. Never apply the comparison as a retroactive debit.
* Approval is currently unique per session. Splitting a partially approved interval does not identify which seconds a manager meant. The preview marks this for review and moves only the minimum determinable credit. A production solution needs dated allocations and a per-session cap under lock, with replay, rejection, reversals and period locks tested. The preview also flags adjusted evidence for review.

## How to reproduce

Use the existing configured PostgreSQL environment and backend Python with the backend directory on PYTHONPATH. Run scripts/preview_workday.py and redirect stdout to a private file outside the repository. It accepts the existing single company with a 26–25 cycle, verifies a read-only repeatable snapshot and rolls it back. The default range is November 26, 2026 through the last closed Cairo day. For bounded batches call main(first, through) with inclusive dates. Each reads one context date on either side. The comparison uses the same inputs for both policies. A stored snapshot may differ from the freshly calculated baseline. Never include the output in source control or CI artifacts. The report covers known attendance and session days, with any missing profiles counted separately.

## Before enabling a policy

1. Introduce a dated company setting. Keep raw UTC instants, existing captured facts, closed sessions and payroll approvals immutable. Avoid a global change to the calendar utility.
2. In services/activity_timeline.py and services/attendance.py share the same allocation per employee across single and bulk reads. Align attendance_refresh, schedules, meetings, time_adjustments, idle_request_periods, leave_management, employee_workspace, shift_reschedules and financial_policy. Invalidate the affected dates and both report periods when a delayed signal arrives. Include the previous and following dates in dependency checks.
3. Review services/session_tracking.py, closed_session_recovery.py, the overtime records and approvals, api/v1/agent.py and employee_portal.py. Keep the physical ledger boundary. The desktop display needs a server-owned date and a counter baseline for unsynced deltas independent of localDayBoundary.ts, dailyCounters.ts and electron/main.ts. Changing the actual offline close timestamp can lose local work.
4. Review screenshot capture, counts, list and deletion routes and services/screenshots.py and screenshot_deletion.py against the chosen evidence windows. Keep file ownership, retention and deletion audit keyed to the original fact. Match activity, employee and attendance APIs, timesheets, CSV and report views, monthly monitoring, task_time and task_history_cache. Task award points in auction_points are dated by the award event. Do not backdate a manager’s acceptance based on work allocation.
5. Review cycle_review, cycle_deductions, deductions, payroll routes and services/payroll.py with the actual payroll cycle. Distinguish separate deduction switches from the paid grace terms. Reconcile totals, split approvals and check frozen cycles across the night of the 25th.
6. Coordinate the admin history dialog, workday timeline, lib/format.ts, attendance, monitoring, payroll, employee profile and portal adapters. Show the arrival of the assigned work day, label next-day ends, distinguish missing tracking from late arrival and split the bar at gaps. Do not change presentation independently of the underlying totals. Verify the tracker separately before a version change.

The preview returns only comparison figures. It does not provide a replacement timeline to production views, update the tracking settings screen, publish a tracker, rewrite history, or revise the current constitution. Those steps depend on a policy decision.
