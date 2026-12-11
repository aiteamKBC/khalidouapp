# Tracker storage and employee screenshot history

## Behavior

- Captures remain durable before HTTP and are removed locally after server
  acknowledgement. Transient, authentication and uncertain delivery failures
  retain the original owner, manifest and image for retry within the fixed
  30-day retention period. Release 2.0.20 expires older images on both server
  and device, including previous-account and unverified images. See
  [the retention release](retention-sync-2.0.20.md) for deletion boundaries.
- Previously the employee gallery returned only the newest 50 captures. It now
  supports bounded 24-image pages for a day or calendar month, employee-local
  timestamps, preview and an optional day timeline. Month selection is a calendar
  month, separate from the payroll reporting month. Missing/deleted captures are
  not recreated and image availability never changes credited time.
- Listing and media access remain company/employee scoped. Calendar boundaries
  use half-open local-midnight ranges, including DST. Equal capture timestamps
  are ordered by UUID as a tie breaker. Existing clients keep a list in `data`;
  pagination and timezone are added in `meta`.
- HTTP cache has a best-effort 64 MiB Chromium budget and is cleared on startup
  and every six hours using `clearCache`, never `clearStorageData`. File logs
  rotate at 5 MiB. Updater downloads require at least 1 GiB free on the profile,
  temp and installation volumes, or more for a large installer. Existing updater
  files, recovery backups and pending employee records are not blindly deleted.
- New captures pause if the screenshot outbox plus the whole display batch would
  exceed 512 MiB, or leave less than 512 MiB free. The reserve grows for large
  atomic SQLite snapshots. Both conditions recover automatically after successful
  uploads or freeing space. Unknown/partial files count toward the queue budget.
  Space is inspected asynchronously, once per minute and again before staging;
  tracking ticks do not scan directories. All displays pass admission together.
- Warnings start below 1 GiB. Work recording and queued retries continue under
  image pressure. An actual persistence failure now shows a recording error,
  rather than implying that a running in-memory timer is safely saved.
- Identity, device tokens, `Local State`, cookies and Electron `userData` stay in
  place. No automatic drive relocation or SQL schema migration is performed.
- WhatsApp privacy is unchanged: native process/application identity or the
  `whatsapp.com` domain triggers irreversible whole-frame pixelation before
  staging/upload. This decision does not inspect message text. The stored image
  cannot be unblurred through the application.

## Risks and recovery

- Space can be consumed by other applications between inspection and write.
  The durable writer still checks complete writes/fsync/atomic replacement;
  failures retain the previous accepted snapshot and warn. A completely full,
  read-only or failing disk cannot guarantee new offline records. Free space or
  repair access promptly; do not delete `offline.sqlite`, outbox manifests or keys.
- The 512 MiB outbox limit bounds new image growth, not all Windows disk usage.
  It deliberately skips future captures during long outages, with a warning,
  while the separate 30-day privacy policy expires old images. Restore
  connectivity to drain recent captures.
- Older installed versions need the signed desktop update before these local
  protections apply. A downloadable release is not device installation evidence.
- A failed update preflight defers download and retries; tracking is not stopped
  for lack of installation space. Unknown old updater payloads remain untouched.
- New captures arriving during page navigation can shift offset pages. Sorting
  is deterministic for a fixed set; returning to page one refreshes live history.
- Rollback: use the existing deployment recovery artifacts and the preceding
  signed installer. The retention migration normalizes policy to 30 days;
  reverting code cannot restore deleted image bytes. Never erase work queues to
  resolve a warning. Keep previous installer/release metadata until rollout is
  verified from actual device evidence.

## Verification scope

Focused tests cover disk reserve, a full outbox, whole-display admission,
inspection failure, partial files, identity changes during disk inspection,
durable writes/reopen and acknowledgement recovery, day/month pagination beyond
50, equal timestamps, employee isolation, local midnight and 23/25-hour DST days.
The browser contract checks bounded pages, month-to-day navigation and employee
authentication. The all-suite quality report binds regression, integration,
network chaos, browser and load results to the exact release source. Production
publication still uses the repository deployment script and its audit; no test
result is implied by this document alone.
