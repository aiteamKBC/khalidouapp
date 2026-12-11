# Retained sync records: diagnosis and status priority

An empty current outbox and recent server contact do not prove that historical
records were delivered. The current sign-in can have no pending uploads while
unverified or earlier-owner records remain on the device. Keep that evidence.

## Status behavior

Previously, any retained record with an online connection replaced the current
upload status, including delayed uploads and missing server acknowledgement.
It also prevented the normal delayed-sync notification from firing.

Current upload failures, pending uploads, offline state and missing confirmation
now determine the current sync status. A separate visible review disclosure shows
the exact retained-record count, including during a delay or intentional pause.
Only a recent acknowledgement and an empty current outbox can show "Current work
up to date"; that label never claims the retained records were uploaded. This change never
binds owners, retries payloads, deletes evidence or changes work-time accounting.

After a full ownership scan finds no matching references, automated ownership
rechecks wait five minutes. Current owner-bound uploads continue on their normal
schedule. An explicit Sync now or a changed sign-in rechecks immediately. A scan
that made progress restarts without cooldown so shrinking page offsets cannot
strand another recoverable record. Transport failures get a 30-second retry delay.
The device retains unverified work records throughout these retries. Release
2.0.20 separately expires image bytes and their screenshot queue rows after
30 days, regardless of owner; this never reassigns records or deletes work time.

## Read-only Windows support probe

Copy both files from `scripts/support/` to the affected computer, then run
`Inspect-Khaliduo-Sync.cmd` as its normal Windows user. No administrator access,
Python installation, application restart or network access is needed.

The probe reads a consistent private temporary copy of `offline.sqlite` using
Windows SQLite in read-only mode. It removes only its own temporary artifacts.
It reads no images and prints no employee names, IDs, credentials, payloads or
paths. The installed database and identity file remain byte-for-byte unchanged.

The `KH_SYNC` summary classifies all pending records by owner. `E`, `P` and `S`
count unverified events, screenshots and local sessions. `SR`, `LR`, `NR` and
`BAD` count unverified screenshots with a server-session reference, local-session
reference, no session reference or unreadable metadata. Reference inspection is
bounded at 1,000 rows; the owner totals still count the complete queue.

The PowerShell script can also return structured aggregate JSON without
`-Summary`. These are diagnostic counts, never a successful recovery claim.
Keep raw databases, logs, identities and screenshots private.

## Recovery requirements

Obtain evidence from the affected device before choosing a repair. Keep existing
company/employee/device proof checks; a current login alone cannot claim old
records. Read server references using the configured live environment. Do not
erase a queue to clear a warning, relabel another owner's work, or invent missing
tracking evidence. Unverifiable work records remain retained for a deliberate
recovery decision; image records follow the fixed 30-day privacy policy.
No installer publication or repair of real retained records is implied
by a status change or a passing diagnostic test.
