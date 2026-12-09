> Historical checkpoint: this report describes its earlier source freeze.
> Current implementation coverage and executed follow-up evidence are in
> [kit status](../000-hci-intake/kit-status.md). Earlier failures and unrun
> observations below are preserved, not retrospectively relabelled.

# Kit Review: Campaigns and recurrence

Verdict: **INCOMPLETE** at this source freeze; final exact-source execution is recorded separately.

Target: functional human review, not a production rollout. Comparison base: `e12105bc99e7db75e4de2860e2a7081f766c8f18`; feature branch `feat/hci-assessment-workflows`. Depth: focused deep for employee data, authorization, encrypted persistence, scoring, migrations and recovery. Kit Review v0.3.2 applied sequentially; no independent-agent claim.

| Requirement | Implementation | Evidence / coverage |
| --- | --- | --- |
| Bounded lifecycle | Purpose/consent/window/retention and max100 per allocation, max1000 per campaign | test_duplicate_allocations_and_idempotent_campaign_requests; bounded service SQL trace |
| Explicit recurrence | Baseline-anchored PCO, annual opt-in, confidential monthly20th; source failure pauses one repeat | test_hci_recurring.py |
| Maintenance | Independent bounded worker, expiry/purge including closed campaigns; idempotent in-app reminders | test_maintenance_is_bounded_idempotent_and_purges_closed_campaign_responses |

## Findings and remaining limits

Employee assignment lists batch-read their own in-app notification records for the current page; the participant cards render available/due-soon notices. There is no outbound email or message dispatch. Paused confidential collection is excluded from reminder creation.

Worker is not deployed/supervised in production. No external email dispatch. Unadapted anonymous activation remains unavailable by owner policy. Explicit identity-linked adaptations and configured well-being support are supported; both collection flags remain off by default outside the synthetic fixture.

Confirmed defects fixed during implementation include unfiltered specialization choices, stretched controls, an assessor-dependent public fingerprint, incomplete source binding and missing human-response review/rubric bounds. Initial test/setup failures remain in private logs; no failed or unrun check is called passed.

## Final execution

Read the final `test-reports/<run>/summary.json`, its source fingerprint and per-stage logs. Private closeout in the parent workspace `.local-dev/hci-completion` identifies the exact report/commit and verdict after execution. Until that exists, integration is **NOT VERIFIED on the frozen source**. UI checks demonstrate functional paths on the tested desktop Chromium fixture; they do not approve the rejected visual design, every viewport or every assistive device.
