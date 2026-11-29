# Critical release scenarios

The release gate checks executed named JUnit cases, not just a green command or
a test count. A missing, failed or skipped variant of a required business
contract rejects deployment. The report must match the exact source contents.

| Area | Evidence |
| --- | --- |
| Work versus idle, lock, sleep | Independent action-only expected seconds; dropped start/end notifications, online and delayed delivery |
| Manual pause | Missing notifications with full state frames; nested pause/lock/sleep; explicit legacy ambiguity |
| Short transitions | Exact 137s stop / 263s return boundaries between minute checkpoints; entirely unlocated transitions require review |
| Paid time | Independent 45-minute paid breaks and 15-minute paid late allowance; 0/1/14/15/16/20/60 minutes late |
| Extra time | Recorded/rejected/approved outcomes; only approved extra seconds enter payable time |
| HTTP and database | Same-response expected totals, malformed/cross-session state rejection, immutable closed sessions; SQLite and migrated disposable PostgreSQL |
| Multiple computers | A device summary and an unrelated metadata commit cannot overwrite the employee-wide day; read-only projections stay independent and explicit batch writes update one existing row |
| Offline storage | Actual SQLite file reopened twice; counters/events/image retained until acknowledgement; owned image cleanup after acknowledgement |
| Delivery failures | Real Electron, loopback API and Toxiproxy; lost responses, retries, concurrent duplicates, actual API restart plus desktop process crash |
| Secure sign-in | Windows enrollment waits for Electron's encryption key on disk; atomic flushed identity file; logout invalidates delayed persistence |
| Clock, identity, dates | Monotonic elapsed time, frozen timers, stale session responses, midnight/DST and offline recovery; device takeover and company/team authorization |
| Full nightly journey | Sign-in, start, idle requests, break bank, meetings, pause, power notifications, offline recovery, quit/relaunch, portal, HR review, attendance and payroll in disposable data |

`scripts/test-khaliduo.ps1 -Suite all -Profile nightly` runs the full local release
gate and writes source fingerprint, named-contract coverage, logs and JUnit.
GitHub also runs the suites and native Windows clock/timezone checks.

The production observer recalculates current attendance read-only every sample,
flags unresolved evidence before shift end, and cannot declare a complete shift
from just one employee's observations. Its private reports contain the employees
and periods requiring review; it never approves overtime or payroll.

Modelled power notifications are not physical laptop sleep tests. Physical
sleep/resume on employee hardware and a complete subsequent production shift
remain separate observations. A successful sync proves delivery, not the truth
of every historical work interval. Legacy evidence that cannot prove manual
intent is labelled for review; projections do not manufacture ledger events.
