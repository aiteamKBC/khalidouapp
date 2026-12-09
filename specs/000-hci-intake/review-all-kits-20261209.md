# Separate all-kit follow-up review — 9 December 2026

Implementation candidate: `9816ac3152a2f4b47460fe97e3e910605908d79a`.
The candidate was committed after the ordered requirements/kit pass. This is a
distinct subsequent phase using Kit Review, followed by fixes and verification;
it is not a review by an independent engineer or agent.

## Requirements pass before this review

- Restored the 000/001 programme/spec/plan/tasks in the integrated branch,
  reconciled historical 001–004 releases, and mapped all23 original sections to
  kits000–011, implementation and acceptance evidence.
- Corrected objective exam storage to preserve `10 * correct / assigned`.
  Previously1/60 gave0.2,31/60 gave5.2 and59/60 gave9.8 on the0–10 scale.
  Results now preserve1/6,31/6 and59/6; only presentation is bounded. Original
  rating instruments require one-decimal reporting, which remains unchanged.
  Historical results/releases are not rewritten.
- Added the requested organization report: pool respondent-level scores only
  when every constituent cohort/dimension is safely released. Protected cohorts
  or complementary missing cells withhold the total. Union/valid-respondent
  slices join existing encrypted differencing and retention checks. Earlier
  fixed reports remain unchanged.

## Findings and fixes

1. **Medium — indistinguishable report choices.** Location:
   `hci_analytics.list_releases` / `ReportsPage`. Trigger: two campaigns for the
   same instrument released within the same viewer minute. The list returned
   code/IDs/time and buttons showed instrument plus a minute-level date, so
   administrators could select the wrong period. This is a complete code trace,
   not a claimed fresh production UI reproduction. Five API variants failed the
   new title assertion before correction. The same bounded scoped join now
   selects campaign title/open/close columns, without decrypting report payloads
   or loading people. Buttons show title and assessment window, with an older-API
   fallback. No result permission or scope is broadened.
2. **Low — invalid file-response paragraph nesting.** Location:
   `HumanReviewBody` → `AssessorFile` → `PrivateFile`. Opening a permitted private
   file renders a block `div` inside the old paragraph wrapper. The authorized
   review flow is reachable and was exercised previously in the browser; the
   invalid content model is established by source trace. No crash/exploit is
   claimed. A block wrapper retains whitespace, content and protected controls.

## Boundary review

| Surface | Result |
| --- | --- |
| Identity/authority | Existing capability, company/team/employee and authentication-generation boundaries retained; totals/list metadata use existing restricted/MWB/company gates |
| Scientific content | No original IDs, wording, keys, references, language constraints or rubric bounds changed;240 numbered items plus two source tasks remain separate from the missing expanded bank |
| Scores | Valid objective zero, invalid/missing/expired states, source reversals/75%-ceiling, rating reporting and human scales retained |
| Aggregates | Independent unequal-group result7 versus unweighted5.5; small/cohort/complementary-six missingness withholds totals; respondent sets remain encrypted and checked |
| Persistence | Frozen/idempotent report values and legacy optional payloads retained; no schema migration or historical score/report rewrite |
| SQL/load | No roster loads, live filters or per-row decryptions in listing; existing paging and1000-audience/500-history/256-slice bounds retained |
| Frontend | Missing organization is not zero; meaningful report selection, bounded score display and source-rubric/file flow retain query/action adapters and design identity |
| HR/tracker | Paid time, input classification, capture and enrollment behavior unchanged by this pass; final-source whole-project regression remains required |
| Governance | Source/rights/privacy/empirical approval, care arrangements and real pilot acceptance remain external facts, not generated test outcomes |

The [earlier integrated review](review-20261209.md) covers unchanged HCI/monolith
boundaries. This pass manually reviews the new changes and immediate consumers,
reusing matching prior evidence for unchanged areas. Unrelated legacy modules
receive repository-wide regression; this is not a fresh manual line-by-line
audit of every unrelated legacy file or a universal security certification.

## Evidence boundary

The precision reproduction failed four cases, including the technical API.
Thirty focused delivery/technical checks then passed;162 real PostgreSQL
contracts passed before organization changes. Organization tests reproduced the
missing feature. Their first post-change private-cohort probe encountered the
intentional `raiseload` guard; it now explicitly selects the authorized encrypted
column, preserving the retention assertion. The title checks reproduced the
review finding. All42 focused delivery/technical/analytics/development checks
passed after these corrections. Earlier failures are retained privately.

The final all-suite report/CI must match the final clean source after fixes.
Baseline3824d91 and preliminary counts do not pass a later revision. The private
`.local-dev/hci-kit-audit` closeout records actual final commit/report/CI and QA
observations. The target is software review, not scientific approval, production
publication or an actual live employee pilot.
