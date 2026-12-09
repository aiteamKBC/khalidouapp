# HCIS operator handoff

Target: human review of the integrated feature, not approval of the complete programme or a live employee rollout. Final execution evidence is kept in the operator's private closeout; a passing software check is not source, design, clinical or anonymity approval.

## Current controls

`HCI_COLLECTION_ENABLED=false` and `HCI_CONFIDENTIAL_COLLECTION_ENABLED=false` are the defaults. Do not change an existing environment as part of simply installing or reviewing the code. The disposable browser fixture explicitly enables identified/confidential collection for synthetic tests. The owner chose continuing tracking/screenshots and identity-linked confidential responses. Originally anonymous sources require a recorded adaptation and reviewed participant instructions; MWB requires an approved support contact and care reference. Private clinical self-screening resources are not questionnaire instruments. No real employee invitations or external messages have been sent.

## Source review and refresh

The authorized original snapshot contains 32 DOCX documents: master, five guides, 20 instruments and six assessor documents. The compiler prepares the 20 instruments/240 original IDs into private question packages and a separate `restricted-assessor` directory. Original bytes/names/folders remain in the immutable snapshot. The newer role/career/inclusion addenda are separate source material and do not automatically replace the original baseline or approve clinical screening.

The corrected English mapping additionally represents its two existing unnumbered writing/speaking tasks using documented internal `source-task:` aliases. These are not new original question IDs or invented technical questions. The 240 numbered IDs remain intact; total digital response items are 242. English reports the five separate source domains. Approved digital listening audio remains a publication prerequisite; the assessor script is never participant content. See [source reconciliation](../000-hci-intake/source-reconciliation-20261209.md).

Run with the existing backend environment, keeping output outside Git:

```text
python scripts/operations/compile_hci_sources.py <authorized-snapshot> --output <new-private-directory>
python scripts/operations/import_hci_drafts.py <private-directory>
```

The second command is a dry-run. An explicitly requested draft import uses `--apply --api <existing-api-base>` and `KHALIDUO_HCI_IMPORT_TOKEN` from a private process environment. It never publishes. Existing matching-source versions are preserved, including incomplete imports/manual edits; inspect those before resuming rather than overwriting them. Credentials and restricted packages do not belong in Git, chat, public design uploads or frontend assets.

Review exact wording, IDs, translations, stimuli, original answer keys/rubrics, references, rights and validation status before publishing any source. The original TEC requires its common five questions plus one approved five-question role bank, not the expanded 60-item technical blueprint. Expanded banks require explicit specialization/stack/category/difficulty and adequate joint coverage. No filler items or scientific thresholds are generated. English test content stays English.

Changes from SharePoint create a new private snapshot and a new reviewed content version; they never change an assigned form. Reuse the existing authorized native read-only folder inventory/fetch procedure. Verify revisions and hashes, and keep assessor material separate. There is no automated writeback to SharePoint.

## Repetition and maintenance

Repeating a campaign is explicit. PCO starts three months after its own baseline and ASP is optionally annual. Monthly development includes PSY, RCL and CPC (optional MWB) on the configured 20th; organisational feedback combines JS, PEOU, PU, TI, OJ, SS and HRE on the configured 10th. These defaults are versioned, including the Europe/London timezone, seven-calendar-day completion window and reminder offsets. Calendar & packages has complete source templates and a scheduling-defaults action; it does not silently launch a campaign. Local time and the original month-day anchor survive calendar/DST changes; ambiguous or missing local times are rejected. Each child uses the same approved active cohort/source and obtains fresh voluntary participation. Retired/unready sources pause that repeat visibly. Missed windows are counted as missed, never as zero-scored submissions. Overlapping scheduled assignments for the same employee and construct are deduplicated.

A separately supervised operator can run `python -m app.jobs.hci --company <id> --admin <id> --once` from `backend`, using its existing configured environment. Without `--once`, it executes bounded batches with a default 30-second idle interval and a two-second backlog drain delay, configurable within 15–300 and 1–30 seconds respectively. It re-evaluates the active operator's scoped grants each iteration, creates idempotent in-app reminders and purges expired response payloads even for closed campaigns. It sends no email. This worker is not installed/enabled in production by this feature implementation, and no HCI scheduling is added to tracking ingestion. See the [completion operations guide](../000-hci-intake/operations-20261209.md) for deployment and recovery boundaries.

## Human checks

1. In the admin HCI workspace, choose a department, explicitly approve its technical tracks/stacks, then set an existing employee's development metadata. The HR job title must remain unchanged.
2. Review a source draft and attach its restricted scoring definition with the actual source reference. Publication/rights confirmation is a separate deliberate action. Source scoring is bound to the reviewed content fingerprint.
3. Create a campaign with purpose, consent, dates/timezone, retention and disclosure choices. Activate only in an approved test/collection environment, then allocate a bounded eligible audience. An incomplete technical form must fail with an actionable explanation.
4. In the employee portal, use **My assessments**: read the purpose, select an available source language, consent, answer, navigate, save/reload and submit. Test one network failure and a retry. Submission must freeze the answers; a lost acknowledgement must not duplicate them or reset the deadline.
5. Check a valid zero versus missing scale data, dimensional results and source-rubric assessor handling. A missed/interrupted attempt must not become zero. Test withdrawal and access from another employee/team/company.
6. Check permitted assessment history and development actions with an owner, due date and review. Adapted confidential participation is identity-linked, with restricted history/results. There must be no anonymity promise, psychological ranking or combined HCIS score.
7. Compare the screens with the final design-system handoff. The rejected old visual direction is not approved by functional test results.

## Remaining programme prerequisites

The owner explicitly selected identity-linked collection with continuing tracking/screenshots; do not describe this as anonymous. Screenshot reviewers may see displayed answers, and screenshots keep their separate retention even if assessment answers are withdrawn. The application records that disclosure and a separate acknowledgement. It does not pause the installed tracker or screenshots. An original source privacy adaptation must preserve question IDs, references and scoring while supplying reviewed participant instructions without the original anonymity promise. The support contact/care reference gates are configuration records; they do not establish a clinical service or institutional validation. Actual care arrangements must exist before live MWB use. Expanded technical source coverage and the newer addenda need reconciliation/approval. Actual pilot observations and scientific validation are human/institutional work, not a successful test count.
