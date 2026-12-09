> Historical checkpoint: this report describes its earlier source freeze.
> Current implementation coverage and executed follow-up evidence are in
> [kit status](../000-hci-intake/kit-status.md). Earlier failures and unrun
> observations below are preserved, not retrospectively relabelled.

# Kit Review: Eligibility and forms

Verdict: **INCOMPLETE** at this source freeze; final exact-source execution is recorded separately.

Target: functional human review, not a production rollout. Comparison base: `e12105bc99e7db75e4de2860e2a7081f766c8f18`; feature branch `feat/hci-assessment-workflows`. Depth: focused deep for employee data, authorization, encrypted persistence, scoring, migrations and recovery. Kit Review v0.3.2 applied sequentially; no independent-agent claim.

| Requirement | Implementation | Evidence / coverage |
| --- | --- | --- |
| Department eligibility | Explicit policy, approved specialization/stack; HR fields unchanged | test_department_policy_controls_specializations_without_guessing_from_job_title; browser policy filtering |
| Technical blueprint | Joint category/difficulty max-flow; structural duplicate rejection; immutable 60-item form | test_hci_blueprint.py; test_hci_forms.py; test_hci_numeric.py |
| Original TEC | Common five plus one intact reviewed five-item role bank | test_original_tec_uses_common_five_and_one_intact_role_bank |

## Findings and remaining limits

An executable pre-fix probe confirmed that archiving an approved department still permitted new technical allocation (actual HTTP200, expected422). Allocation now locks and requires an active company department. Employee locks are acquired in stable order across sibling campaigns so parallel objective allocations cannot both accept the same unseen form. The real PostgreSQL concurrency contract requires exactly one200, one409 and one persisted assignment. The focused PostgreSQL run passed107 cases after this correction; final integrated evidence remains separate.

Actual expanded banks and job-family mapping require source approval; structural identity is not a semantic-uniqueness proof.

Confirmed defects fixed during implementation include unfiltered specialization choices, stretched controls, an assessor-dependent public fingerprint, incomplete source binding and missing human-response review/rubric bounds. Initial test/setup failures remain in private logs; no failed or unrun check is called passed.

## Final execution

Read the final `test-reports/<run>/summary.json`, its source fingerprint and per-stage logs. Private closeout in the parent workspace `.local-dev/hci-completion` identifies the exact report/commit and verdict after execution. Until that exists, integration is **NOT VERIFIED on the frozen source**. UI checks demonstrate functional paths on the tested desktop Chromium fixture; they do not approve the rejected visual design, every viewport or every assistive device.
