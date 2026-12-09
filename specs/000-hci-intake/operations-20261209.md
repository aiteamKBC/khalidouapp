# HCIS operations and QA boundaries

## Scope and switches

This extension uses the existing backend, employee identities and active admin
dashboard. HR Manager and desktop tracking retain their existing paths. The
implementation branch is `feat/hci-assessment-workflows`; preparing local QA does
not deploy production, merge main or publish an installer.

`HCI_COLLECTION_ENABLED=false` and `HCI_CONFIDENTIAL_COLLECTION_ENABLED=false`
remain the configuration defaults. Tests explicitly enable collection only in
the guarded disposable fixture. Installing code must not change a configured
environment or invite real employees automatically.

Settings versions contain specialisations, stacks, technical blueprints and
scheduling defaults. A proposed default is read-only until an administrator
creates and explicitly publishes a reviewed version. Future tracks start
inactive. New campaigns freeze technical/scheduling configuration; existing
attempts retain their question set, duration and reviewed accommodations.

## Backend and worker rollout

Use the existing deployment tools after a requested release. Back up the existing
database with the standard authorised backup process and verify recovery first.
Deploy the backend and apply Alembic through `20261209_000073` before deploying
the web bundle that consumes the new routes. Keep private media, signing keys and
environment files outside the public bundle and Git. Retain the existing web
asset generations as required by the main application release procedure.

Run a separate supervised worker in the backend's existing environment:

```text
python -m app.jobs.hci --company <existing-company-uuid> --admin <authorised-operator-uuid> --once
python -m app.jobs.hci --company <existing-company-uuid> --admin <authorised-operator-uuid> --interval-seconds 30 --drain-delay-seconds 2
```

Use an active operator with the required HCI campaign/maintenance grants. Grants
are rechecked on every iteration; do not use a copied token or a shared password.
The process emits aggregate operation counts and error types, without response
content. A failed one-shot exits unsuccessfully. Configure the existing service
supervisor to restart on process failure and keep its private environment and
logs restricted. Observe a successful one-shot, next-due timestamps, notification
deduplication, source-retirement pause and retention before enabling repeat work.
No worker is installed in production merely by this implementation.

The worker handles at most 100 records per maintenance operation and uses skip-locked
claims. It drains a backlog with a bounded delay; it does not join tracker
ingestion, send external messages or keep an HTTP request open. In-app notices
contain availability/deadline facts, never sensitive assessment results.

Templates preserve all original instrument codes. Packages launch atomically;
there is no partially invited first session after a later eligibility failure.
Enable package recurrence explicitly after launch. Onboarding repeats only its
PCO baseline and optional annual ASP; it does not repeat objective exams or all
onboarding questionnaires. Purposeful technical/English retesting requires an
agreed purpose and an unseen alternate form.

## Privacy, media and reports

Confidential participation is identified, with the owner's chosen screenshot
disclosure and separate acknowledgement. General HR authority does not grant
assessor or MWB access. Department and employee ownership are checked server-side.
Private routes use no-store responses, including ordinary error responses.

Speaking uploads use bounded PCM WAV files; optional work samples use passive
UTF-8 plain text. Source audio has no autoplay. The application does not activate
a microphone or accept executable/archive/document uploads. Uploads are encrypted,
owned by the attempt/item and subject to the same withdrawal/retention lifecycle.
Only an explicitly reviewed accommodation can expose an approved transcript.

Reports freeze a closed campaign after human marking. They show separate source
dimensions, valid counts, descriptive statistics and missingness, with cells
below seven and complementary small missing cells suppressed. Organization
summaries pool individual eligible results only when every constituent cohort
and dimension is safely released; otherwise the total is omitted. Their actual
respondent slices join the same disclosure checks and encrypted retention.
Earlier frozen reports are not retroactively changed. Arbitrary live
filters are omitted; related retained cohort releases are
checked for small differences. This is a bounded disclosure control, not a claim
of differential privacy or anonymity. Previously downloaded reports cannot be
retracted by the application.

Assessment retention erases encrypted answers, results, response files and
derived report payloads/cohort membership. Frozen audit/provenance facts remain;
source assets are governed separately. Withdrawal removes the attempt response
payload and attachments, not workplace screenshots or an already released
aggregate. Do not promise otherwise to participants.

Development plans are shared with the employee only when an administrator
explicitly selects that option. Shared fields include the agreed need/action,
owner, due date, progress and follow-up assessment. Private review notes and
outcome evidence references are not part of the employee response.

## Recovery and QA

If a deployment fails, stop the separate worker and disable new collection in
the authorised environment while preserving accepted data. Restore the previous
application build or the verified backup using the established recovery process.
Do not downgrade schema tables containing new production records as a routine
rollback. Disposable PostgreSQL migration downgrade tests demonstrate that legacy
HR rows survive; they do not prove production backup recovery.

The exact-source gate is:

```text
backend/.venv/Scripts/python.exe scripts/test_khaliduo.py --suite all --profile quick --seed 20261209
```

It checks the actual worktree fingerprint and rejects source changes during the
run. Use the final report's actual status, failures/skips and scope; previous
passing reports do not approve later changes. Native clock/power experiments
remain in the disposable VM procedure, never on the owner's working machine.

Human QA uses only the guarded local E2E stack at `http://127.0.0.1:5175` and its
private synthetic access file. Official imported source versions remain drafts;
published examples are visibly synthetic. Start/stop with the existing
`e2e/lib/up.ts` and `e2e/lib/down.ts` tools. Starting fresh resets that disposable
fixture, so preserve any desired synthetic QA notes first. The private closeout
records whether the final preview is actually running and what was exercised.

Real source/rights review, care arrangements, empirical validation and the
missing expanded technical source bank remain separate prerequisites for live
use. They must not be replaced with test-fixture approvals.
