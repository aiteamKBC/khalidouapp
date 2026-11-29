# Production operation and validation

The desktop release is 2.0.10. Operational changes do not require publishing
the same desktop version again. Application changes still follow the quality
gate and the time-ledger constitution.

## Runtime requirements

- Backend: Python 3.12 on Ubuntu 24.04, the exact direct pins in
  `backend/requirements.txt`, and a successful `python -m pip check`.
- Dependency installer: pip 26.3. `scripts.check_runtime_requirements` rejects
  missing packages and versions that differ from the declared pins.
- Database: PostgreSQL with the repository's single Alembic head. A backup
  made with pg_dump 18 was restored and checked with a disposable PostgreSQL 18
  instance; this does not require replacing the production database.
- Dashboard build: Node 22–24 and `npm ci` from its committed package lock.
- Desktop: supported Windows x64 machines, an enrolled employee identity,
  private per-user token storage, and HTTPS access to the API/update feed.
  The current installer is approximately 120 MB. Its internal signing chain
  requires a trusted initial installation; certificate continuity must be
  preserved across subsequent releases.

The API and dashboard bind to loopback and run as `www-data`, behind the
existing HTTPS reverse proxy. The API has 12 worker threads, a database pool
of 10 plus 2 overflow connections, and bounded tracking-ingestion admission.
Keep the worker/connection limits aligned when changing the process count.

The deployment procedure prepares a separate, requirement-addressed runtime
while the existing API continues running. It checks dependencies and imports
as the service account before switching the `venv` pointer. If activation or
database readiness fails, the previous runtime is restored. Previous runtime
directories are retained for rollback and must not be deleted while in use.

## Evidence, capacity, and limits

The 29 November evidence is in the private local/server audit reports:

- End-to-end, authenticated duplicate-delivery load, database migrations,
  permissions, and generated time scenarios passed for desktop 2.0.10.
- Live HTTP checks use two newly created synthetic companies, including
  company-owner accounts, private screenshots, and denied foreign-tenant
  writes. The fixtures and their files are removed afterwards.
- A real Windows suspend/resume cycle reported by 2.0.10 lasted approximately
  226 seconds and added no work, idle-counter time, or screenshots. This is
  observed device evidence, not a remotely commanded power test or a kernel
  event-log inspection.
- A read-only observer covers the full 30 November shift and finalizes after
  18:30 Africa/Cairo. Before that deadline its result remains pending. It
  samples every 15 minutes, recomputes attendance without persisting it, and
  disables its own timer after its final report.

The existing VPS has 4 logical CPUs and 16 GiB RAM and is shared with other
applications. The API and dashboard together used approximately 0.5 GiB during
the audit, while host available memory was approximately 3 GiB. These are
measurements, not a guaranteed maximum employee count. Capacity must be tested
with the intended simultaneous devices and screenshot rate before expansion.

Screenshot storage occupied approximately 51 GiB during the audit. The current
company retains screenshots for 90 days; storage sizing must use actual upload
bytes per day multiplied by retention, plus database backups and headroom.
Do not silently lower a customer's retention policy to fit the disk.

## Recovery and scheduled jobs

`khaliduo-database-backup.timer` creates a private PostgreSQL custom-format
archive and a 0600 application-environment copy each day at 04:45–04:50 Cairo.
It retains 14 days of its own completed snapshots under
`/var/backups/khaliduo/automatic-database`; unrelated incident and deployment
backups are never pruned. Application keys are essential for salary recovery.
Never publish or attach environment copies to issues or chat messages.

An actual restore into an isolated Unix-socket-only database verified the
schema, validated constraints, decrypted a salary value without displaying it,
and matched 133 known attendance results. The temporary database was removed.
The daily archive's list check is not a replacement for periodic full restores.

The new daily job covers the database and configuration, not screenshot
binaries. Complete disaster recovery additionally requires an independently
secured off-server destination for the database, application keys, screenshot
files and task attachments. A backup stored only on the same VPS does not
protect against loss of that VPS. No external storage account was configured
or billed by this review.

Inspect the shift observer without exposing employee data publicly:

```sh
systemctl list-timers khaliduo-release-observer.timer
cat /var/backups/khaliduo/release-observation-20261130/latest.json
# After finalization:
cat /var/backups/khaliduo/release-observation-20261130/final.json
```

The three previously identified old devices are excluded from this observation
at the owner's instruction. Their version fields and tracking access remain
unaltered. Observational findings never automatically deduct employee hours.
