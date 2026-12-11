# Release 2.0.20: HR administration, sync and image expiry

This combined release keeps tracker changes and returns administration to HR.
HCI admin entry points redirect to the permitted HR home; existing HCI employee
participation and stored data remain available for later development.

Previously the configured server policy could remain at 90 days although the
default was 30, and local unverified images had no age expiry. The migration now
sets every tracking policy to 30 and enforces that value in API and database.
Server maintenance deletes image originals and thumbnails in committed batches,
soft-expires screenshot rows, and safely scans recognized old orphan image
objects. Expired initiation, upload and completion return HTTP 410, preventing
recreation. Exactly 30 days is retained; older means strictly before the cutoff.

The desktop runs bounded maintenance every minute after server clock calibration.
An uncalibrated clock or Windows clock more than five minutes away from server
time defers destructive work. Current and known legacy app screenshot folders
are scanned, including prior-account and unverified captures. Metadata capture
time determines age; missing metadata falls back conservatively to the newest
image/manifest file timestamp. Unknown age, symlinks, unrelated filenames,
outside paths and in-flight uploads are retained for a later pass. Recent
contradictory metadata preserves the image. Failed file removals preserve queue
rows and retry. A successful removal retires only its screenshot queue row.

Work sessions, activity events, hours, ownership, tokens and identity files are
unchanged. Chromium HTTP cache still clears at startup and every six hours;
storage containing sign-in state is not cleared. App maintenance does not clean
unrelated Windows files. Deleting expired pictures is irreversible and takes
precedence over recovering their ownership; it grants no work credit.

Current sync status and the earlier-record disclosure are independent. Ownership
rechecks back off after a full no-progress scan, while current uploads continue.
The heartbeat includes aggregate image-cleanup evidence (counts, bytes, failure
counts and completion) without paths or employee content. Counts are cumulative
for the current app process; completion describes that bounded sweep only.

Verification covers the exact cutoff, rejected recreation, actual PostgreSQL
policy migration, old unowned images, legacy paths, junction refusal, failed
deletion/retry, clock calibration/skew and actual SQLite reopen with unchanged
work tables. Full release validation uses the exact-source all-suite report;
published download metadata alone does not prove installation or local cleanup.
Offline devices and failed update preflights require later device evidence.

Rollback uses the prior signed installer and existing deployment backups.
Schema downgrade removes the policy constraint, without restoring image bytes
or silently changing the owner's chosen retention value. Production metadata
backups intentionally exclude screenshot binaries. Keep audit exports private.
