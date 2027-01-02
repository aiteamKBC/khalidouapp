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

## What the comparison found

The two investigated early starts used automatic start. A filter on the
daily rollover label would miss them. Treat the first work after a long gap as
a separate arrival, even when the original session stayed open. The private
comparison from 26 November through 31 December 2026 ran on 1,426 employee days.
The two candidate rules disagreed on 36. Keep all identified rows outside Git.

A fixed shift with no arrival cannot earn idle credit from an unattended open
session. Approved meetings remain independent evidence. Before this change,
one pre-arrival interval could feed both lateness and eligible idle. Payroll
adds the two enabled deductions independently, including any policy lateness
amount. This is a risk of overlap, not evidence of two charges on a payslip.
Removing pre-arrival idle can also remove paid idle grace. Never turn the
comparison into a retroactive deduction.

## Read paths and exceptions

* Timekeeping workday_preview owns continuity and split boundaries.
  Workday_comparison projects neighbouring evidence for bulk and individual
  attendance. Corrections still refer to the dated calendar evidence. Mixed
  corrections and pre-existing partial overtime are marked for review.
* Activity timelines, attendance history, monitoring and employee workspace
  use the projected arrival and next-day label. Timeline gaps remain visible.
  Timesheet and report exports use the same boundary with team scope retained.
* Screenshots keep their timestamps. Employee and admin day or month searches,
  attendance counts, timesheets and report counts apply the start and end
  transfers. Explicit timestamp queries, retention, meeting evidence and
  task-specific evidence use the original capture time.
* Dated overtime decisions follow the earning day even across a 25/26 boundary.
  Payroll consumes projected attendance. Delayed session updates invalidate
  adjacent earned dates without paying a second copy. Existing payroll run
  locks and edit permissions remain in force.
* Task points are posted on final acceptance. Work dates cannot re-date a
  point award or modify the raw task timer. Fingerprint and machine activity
  logs remain observations at their real instants.
* Device counters use a server projection for display. No edit to session
  splitting, offline queue order or recovery. A device that has not refreshed
  may still be displaying local counters.
* A zero cutoff turns off transfers. After activation the fixed-shift idle
  correction still applies. Review before a future policy change. Do not
  mutate active or prior rule dates.

## How to reproduce

Use the existing configured PostgreSQL environment and backend Python with the backend directory on PYTHONPATH. Run scripts/preview_workday.py and redirect stdout to a private file outside the repository. It accepts the existing single company with a 26–25 cycle, verifies a read-only repeatable snapshot and rolls it back. The default range is November 26, 2026 through the last closed Cairo day. For bounded batches call main(first, through) with inclusive dates. Each reads one context date on either side. The comparison uses the same inputs for both policies. A stored snapshot may differ from the freshly calculated baseline. Never include the output in source control or CI artifacts. The report covers known attendance and session days, with any missing profiles counted separately.
