# HCIS operator handoff

Target: human review of the integrated feature, not approval of the complete programme or a live employee rollout. Final execution evidence is kept in the operator's private closeout; a passing software check is not source, design, clinical or anonymity approval.

## Current controls

`HCI_COLLECTION_ENABLED=false` and `HCI_CONFIDENTIAL_COLLECTION_ENABLED=false` are the defaults. Do not change an existing environment as part of simply installing or reviewing the code. The repository's disposable browser fixture explicitly enables identified collection for synthetic tests. Anonymous and MWB activation remain unavailable; private clinical resources are not questionnaire instruments. No real employee invitations or external messages have been sent.

## Source review and refresh

The authorized original snapshot contains 32 DOCX documents: master, five guides, 20 instruments and six assessor documents. The compiler prepares the 20 instruments/240 original IDs into private question packages and a separate `restricted-assessor` directory. Original bytes/names/folders remain in the immutable snapshot. The newer role/career/inclusion addenda are separate source material and do not automatically replace the original baseline or approve clinical screening.

Run with the existing backend environment, keeping output outside Git:

```text
python scripts/operations/compile_hci_sources.py <authorized-snapshot> --output <new-private-directory>
python scripts/operations/import_hci_drafts.py <private-directory>
```

The second command is a dry-run. An explicitly requested draft import uses `--apply --api <existing-api-base>` and `KHALIDUO_HCI_IMPORT_TOKEN` from a private process environment. It never publishes. Existing matching-source versions are preserved, including incomplete imports/manual edits; inspect those before resuming rather than overwriting them. Credentials and restricted packages do not belong in Git, chat, public design uploads or frontend assets.

Review exact wording, IDs, translations, stimuli, original answer keys/rubrics, references, rights and validation status before publishing any source. The original TEC requires its common five questions plus one approved five-question role bank, not the expanded 60-item technical blueprint. Expanded banks require explicit specialization/stack/category/difficulty and adequate joint coverage. No filler items or scientific thresholds are generated. English test content stays English.

Changes from SharePoint create a new private snapshot and a new reviewed content version; they never change an assigned form. Reuse the existing authorized native read-only folder inventory/fetch procedure. Verify revisions and hashes, and keep assessor material separate. There is no automated writeback to SharePoint.

## Repetition and maintenance

Repeating a campaign is explicit. PCO starts three months after its own baseline, optional ASP/CPR is annual, and approved confidential monthly cycles must open on the 20th. Local time and the original month-day anchor survive calendar/DST changes; ambiguous or missing local times are rejected. Each child uses the same approved active cohort/source and obtains fresh voluntary participation. Retired/unready sources pause that repeat visibly. Missed windows are counted as missed, never as zero-scored submissions.

A separately supervised operator can run `python -m app.jobs.hci --company <id> --admin <id> --once` from `backend`, using its existing configured environment. Without `--once`, it executes bounded work once a minute. It re-evaluates the active operator's scoped grants each iteration, creates idempotent in-app reminders and purges expired response payloads even for closed campaigns. It sends no email. This worker is not installed/enabled in production by this feature implementation, and no HCI scheduling is added to tracking ingestion.

## Human checks

1. In the admin HCI workspace, choose a department, explicitly approve its technical tracks/stacks, then set an existing employee's development metadata. The HR job title must remain unchanged.
2. Review a source draft and attach its restricted scoring definition with the actual source reference. Publication/rights confirmation is a separate deliberate action. Source scoring is bound to the reviewed content fingerprint.
3. Create a campaign with purpose, consent, dates/timezone, retention and disclosure choices. Activate only in an approved test/collection environment, then allocate a bounded eligible audience. An incomplete technical form must fail with an actionable explanation.
4. In the employee portal, use **My assessments**: read the purpose, select an available source language, consent, answer, navigate, save/reload and submit. Test one network failure and a retry. Submission must freeze the answers; a lost acknowledgement must not duplicate them or reset the deadline.
5. Check a valid zero versus missing scale data, dimensional results and source-rubric assessor handling. A missed/interrupted attempt must not become zero. Test withdrawal and access from another employee/team/company.
6. Check permitted assessment history and development actions with an owner, due date and review. There must be no individual anonymous history or psychological/HCIS ranking.
7. Compare the screens with the final design-system handoff. The rejected old visual direction is not approved by functional test results.

## Remaining programme prerequisites

Anonymous issuance/collection, logging separation, verified untracked entry, safe aggregate releases including small/complementary/differencing safeguards and an independently reviewed protocol are not implemented/verified by the identified flow. A browser on a tracked machine is not automatically a private environment. MWB also requires its separate care, consent, access and retention workflow. Expanded technical source coverage and the newer addenda need reconciliation/approval. Actual pilot observations and scientific validation are human/institutional work, not a successful test count.
