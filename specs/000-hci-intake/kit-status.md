# All-kit completion and evidence

Current notice, 12 December 2026: coverage and test records below are historical,
source-bound evidence. HCI administration is now deferred under
[the 11 December decision](../../docs/hr-only-admin.md). These records do not mean
its screens are currently enabled or that scientific/pilot approvals exist.
Start new work from [the current handoff](../../docs/teammate-handoff.md).

Reconciled in kit order on 9 December 2026 after the owner's further instruction.
This is the current programme index. Earlier `INCOMPLETE at source freeze`
reviews are historical checkpoints, not the current execution record.

## Software coverage by kit

| Kit | Implemented and traced | Contract evidence |
| --- | --- | --- |
| [000](README.md) | Original requirements, architecture/source inventory, conflicts and owner decisions | Master prompt + unchanged original source hashes; [reconciliation](source-reconciliation-20261209.md) |
| [001](../001-admin-workspace-selector/spec.md) | Workspace/auth/HR/employee compatibility and approved brand | `workspaces.spec.ts`; historical PR 28 and existing same-source browser evidence |
| [002](../002-hci-foundation/spec.md) | Explicit grants, company/team scope, departments and lazy shell | `test_hci_context_is_small_and_hr_authority_does_not_grant_assessor_access`; owner/grant/company-scope contracts |
| [003](../003-hci-employee-profiles/spec.md) | Existing identity, explicit department/track/stack/level, revision-safe edits | `test_hci_profiles_reuse_employee_identity_and_reads_never_create_metadata`; profile/HR preservation, archived/cross-company and fixed-budget contracts |
| [004](../004-hci-content-library/spec.md) | Source/version lifecycle, hashes/IDs, private assessor payloads and media | `test_source_review_publication_and_retirement_preserve_immutable_versions`; separate assessor/private-source and no-preload contracts |
| [005](../005-hci-eligibility-forms/spec.md) | Reviewed catalogs, complete joint 60-item forms, frozen timing, original TEC and alternate forms | `test_expanded_form_preserves_quotas_adjustment_keys_and_alternate_retest`; incomplete-publication, audience/level and retest contracts |
| [006](../006-hci-source-scoring/spec.md) | 20 source instruments; 240 numbered items + two English tasks; separate domains, source rubrics and objective ratio precision | Original Word/compiler/import comparisons; five-domain English and `test_objective_sixty_item_score_preserves_the_source_ratio` contracts |
| [007](../007-hci-campaigns-calendar/spec.md) | Atomic short-session packages, complete code sets, frozen calendar/recurrence and bounded worker | `test_plan_idempotent_company_scope_and_atomic_launch`; real PG mutex/reminder races; DST/overlap/retention contracts |
| [008](../008-hci-participant-assessments/spec.md) | Own consent/language, disclosure, secure saves/retry/resume, timer/media/review/submit/withdraw | Actual JWT browser journeys; language/numeric/media/privacy and lost-ack tests |
| [009](../009-hci-results-development/spec.md) | Scoped results, human rubric marks, fixed safe reports/organization summaries, explicitly shared actions/progress/follow-up | Valid-zero/missingness, weighted organization output only from fully released cells, seven-person/cohort differencing, original rubric and private-note exclusion contracts |
| [010](../010-hci-verification/spec.md) | Distinct post-implementation code review, architecture/type/static/regression checks and fixes | Separate review report and exact-source all-suite/CI execution record |
| [011](../011-hci-pilot-readiness/spec.md) | Private owner QA, source refresh/import, worker and rollout/recovery handoff | [Operator handoff](../011-hci-pilot-readiness/operator-handoff.md); actual synthetic preview/worker proofs; real pilot prerequisites below |

Tests named here are acceptance contracts, not substitutes for reading their
actual assertions or results. Pure helpers, scoped API/PG persistence, real JWT
browser execution and deployment evidence have different scopes.

## Source-bound execution

Baseline `3824d91f7543bbabf154be8d8fc104af7d000abb` passed the exact-source
`all/quick` gate: 1,869 executed cases, no failures/skips, 167 named contracts;
[CI 48213248623](https://github.com/aiteamKBC/khalidouapp/actions/runs/48213248623)
passed all three jobs. Its local report is
`test-reports/20261209-022943-767880-20261209/summary.json`.

The follow-up found premature one-decimal storage of objective exam accuracy.
Independent 60-item checks reproduced 0.2 instead of 1/6, 5.2 instead of 31/6
and 9.8 instead of 59/6; the actual technical API reproduced 5.2 as well.
Objective results now preserve the source ratio; display precision is bounded
separately. Rating-scale one-decimal reporting remains as required by the actual
instrument documents. Historical saved results/releases are not rewritten.
The 30 focused delivery/technical tests passed after this correction.

The same requirements pass found no organization-level report in the existing
department-only release. New fixed reports now pool respondent-level scores
only when every constituent cohort and dimension is safely released. Protected
departments/missing cells withhold the total; the pooled audience and valid
dimension slices participate in the existing difference checks and retention.
Independent unequal-group cases distinguish a weighted mean of7 from an
incorrect mean of department averages of5.5. Legacy releases remain immutable.

That baseline does **not** pass later source changes. The separate follow-up
review and final private closeout must name the final clean commit, matching
all-suite report and CI head. Failed preliminary runs remain retained privately.
The operator's ignored `.local-dev/hci-kit-audit` contains this follow-up evidence;
the earlier `.local-dev/hci-completion` records remain historical.

The [separate follow-up code review](review-all-kits-20261209.md) records the
post-candidate phase, fixes and actual verification boundaries.

## Live programme prerequisites, not software checkboxes

Software QA does not complete actual pilot participation, human acceptance,
scientific validation or institutional approval. The original expanded technical
bank and approved English recording are absent from inspected sources. Actual
source/rights/privacy reviews, MWB care arrangements and empirical validation
must be supplied/recorded before corresponding live use. No new production
publication or employee invitation is implied by this kit-completion request.

The owner's continuing-screenshots decision remains explicit identity-linked
confidential collection, including M4/M5 adaptations. It is not anonymous.
